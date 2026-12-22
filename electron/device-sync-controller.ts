import { randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";

import type { DeviceInfo, SyncProgress } from "../core/domain/device-sync";
import type { Repositories } from "../core/ports/repositories";
import { resolveDeviceInfo } from "../core/use-cases/device-sync";
import type {
  DesktopDeviceSyncController,
  DeviceSyncState,
} from "../lib/device-sync-types";
import { startDiscoveryResponder, type DiscoveryResponder } from "./device-sync-discovery";
import { startDeviceSyncServer, type DeviceSyncServer } from "./device-sync-server";

export interface DeviceSyncControllerOptions {
  repositories: Repositories;
  deviceName?: string;
  bind?: string;
  /** Tests pin the port to reuse a paired phone's saved address; production uses 0. */
  port?: number;
  now?: () => Date;
  replaceTimeoutMs?: number;
  /** Tests turn the UDP responder off so parallel files never fight over the port. */
  discovery?: boolean;
}

const VIRTUAL_ADAPTER = /vEthernet|Hyper-V|WSL|Docker|VirtualBox|VMware|Loopback|Tailscale|ZeroTier|Radmin|VPN|TAP|TUN/i;

function isPrivateLan(address: string): boolean {
  return (
    address.startsWith("192.168.") ||
    address.startsWith("10.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(address)
  );
}

/**
 * The address a phone on the home Wi-Fi can reach: real adapters beat virtual
 * ones (Hyper-V, WSL, Docker, VPN), and private LAN ranges beat anything else.
 */
export function pickLanAddress(
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): string | null {
  const candidates: { name: string; address: string }[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) {
        candidates.push({ name, address: entry.address });
      }
    }
  }
  const score = (candidate: { name: string; address: string }): number =>
    (VIRTUAL_ADAPTER.test(candidate.name) ? 0 : 2) +
    (isPrivateLan(candidate.address) ? 1 : 0) +
    (candidate.address.startsWith("192.168.") ? 1 : 0);
  candidates.sort((a, b) => score(b) - score(a));
  return candidates[0]?.address ?? null;
}

/**
 * Owns the receiver while the desktop's sync window is open: starts and stops
 * the HTTP server and the discovery responder, remembers the last result and
 * the pending replace request waiting for the owner's answer.
 */
export function createDeviceSyncController(
  options: DeviceSyncControllerOptions,
): DesktopDeviceSyncController {
  const { repositories } = options;
  const now = options.now ?? ((): Date => new Date());
  const bind = options.bind ?? "0.0.0.0";
  let server: DeviceSyncServer | null = null;
  let discovery: DiscoveryResponder | null = null;
  let phase: DeviceSyncState["phase"] = "idle";
  let message: string | null = null;
  let result: DeviceSyncState["result"] = null;
  let pendingReplace: DeviceSyncState["pendingReplace"] = null;
  let progress: SyncProgress | null = null;
  let devicePromise: Promise<DeviceInfo> | null = null;

  function localDevice(): Promise<DeviceInfo> {
    devicePromise ??= resolveDeviceInfo(
      repositories.settings,
      "desktop",
      options.deviceName ?? "Компьютер",
      () => randomUUID(),
      now(),
    );
    return devicePromise;
  }

  async function state(): Promise<DeviceSyncState> {
    const devices = await repositories.deviceSync.listDevices();
    const lastSyncAt =
      devices
        .map((row) => row.lastSyncAt)
        .filter((value): value is string => value !== null)
        .sort()
        .at(-1) ?? null;
    let url: string | null = null;
    if (server !== null) {
      const lan = pickLanAddress();
      url = lan === null ? server.url : `http://${lan}:${server.port}`;
    }
    return {
      open: server !== null,
      code: server?.code ?? null,
      expiresAt: server?.expiresAt ?? null,
      url,
      phase: server === null ? "idle" : phase,
      message,
      devices: devices.map((row) => ({
        id: row.id,
        name: row.name,
        platform: row.platform,
        createdAt: row.createdAt,
        lastSyncAt: row.lastSyncAt,
      })),
      result,
      lastSyncAt,
      pendingReplace,
      progress,
      startedAt: null,
      codeExpired: false,
      codeBlocked: false,
      peerActivity: null,
      lastReport: null,
      unseenReport: false,
    };
  }

  async function stop(): Promise<void> {
    const activeServer = server;
    server = null;
    if (activeServer !== null) await activeServer.close();
    const activeDiscovery = discovery;
    discovery = null;
    if (activeDiscovery !== null) await activeDiscovery.close();
  }

  return {
    state,

    async open(): Promise<DeviceSyncState> {
      if (server !== null) return state();
      const device = await localDevice();
      const started = await startDeviceSyncServer({
        repositories,
        device,
        bind,
        port: options.port ?? 0,
        now,
        ...(options.replaceTimeoutMs === undefined ? {} : { replaceTimeoutMs: options.replaceTimeoutMs }),
      });
      server = started;
      phase = "waiting";
      message = null;
      result = null;
      pendingReplace = null;
      progress = null;
      started.onEvent((event) => {
        if (event.kind === "pending-replace") {
          pendingReplace = { deviceId: event.deviceId, deviceName: event.deviceName };
        } else if (event.kind === "progress") {
          if (phase === "done" && event.progress.stage !== "exchange") {
            // Image uploads arrive after «done»; they must not revive the line.
          } else {
            if (event.progress.stage === "exchange" && event.progress.done === 0) {
              result = null;
              phase = "syncing";
            }
            progress = event.progress;
          }
        } else if (event.kind === "done") {
          pendingReplace = null;
          progress = null;
          result = {
            completedAt: now().toISOString(),
            durationMs: 0,
            toPhone: null,
            toDesktop: event.summary,
            warning: null,
            error: null,
            lost: false,
          };
          phase = "done";
        }
      });
      if (options.discovery !== false) {
        try {
          discovery = await startDiscoveryResponder({
            port: started.port,
            name: device.name,
            id: device.id,
            bind,
          });
        } catch {
          // Another program may hold the UDP port; the manual address still works.
          discovery = null;
        }
      }
      return state();
    },

    async close(): Promise<DeviceSyncState> {
      await stop();
      phase = "idle";
      message = null;
      result = null;
      pendingReplace = null;
      progress = null;
      return state();
    },

    async forget(id: string): Promise<DeviceSyncState> {
      await repositories.deviceSync.removeDevice(id);
      if (pendingReplace?.deviceId === id) pendingReplace = null;
      return state();
    },

    async answerReplace(accept: boolean): Promise<DeviceSyncState> {
      server?.answerReplace(accept);
      pendingReplace = null;
      message = accept ? "Замена данных подтверждена" : "Замена данных отклонена";
      return state();
    },

    async newCode(): Promise<DeviceSyncState> {
      return state();
    },

    async acknowledge(): Promise<DeviceSyncState> {
      return state();
    },

    async leave(): Promise<DeviceSyncState> {
      await stop();
      phase = "idle";
      message = null;
      result = null;
      pendingReplace = null;
      progress = null;
      return state();
    },

    isSyncing(): boolean {
      return phase === "syncing";
    },

    async closeServer(): Promise<void> {
      await stop();
    },
  };
}
