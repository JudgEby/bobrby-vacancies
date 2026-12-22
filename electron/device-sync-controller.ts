import { randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";

import type { DeviceInfo, SyncProgress, SyncReport } from "../core/domain/device-sync";
import type { Repositories } from "../core/ports/repositories";
import { resolveDeviceInfo } from "../core/use-cases/device-sync";
import {
  LAST_SYNC_REPORT_KEY,
  type DesktopDeviceSyncController,
  type DeviceSyncState,
} from "../lib/device-sync-types";
import { parseSyncReport } from "../lib/device-sync-view";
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
  /** A sync with no phone request for this long is reported lost. */
  lostTimeoutMs?: number;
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
 * the HTTP server and the discovery responder, follows one running sync
 * (progress, the phone's activity, startedAt), keeps the last report in
 * settings, and closes the receiver by itself when the owner left the screen
 * while a sync was still running.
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
  let result: SyncReport | null = null;
  let lastReport: SyncReport | null = null;
  let reportLoaded = false;
  let pendingReplace: DeviceSyncState["pendingReplace"] = null;
  let progress: SyncProgress | null = null;
  let peerActivity: SyncProgress | null = null;
  let startedAt: string | null = null;
  let unseenReport = false;
  let autoClose = false;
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

  async function ensureReport(): Promise<void> {
    if (reportLoaded) return;
    reportLoaded = true;
    try {
      lastReport = parseSyncReport(await repositories.settings.get(LAST_SYNC_REPORT_KEY));
    } catch {
      lastReport = null;
    }
  }

  function saveReport(report: SyncReport): void {
    lastReport = report;
    void repositories.settings
      .set(LAST_SYNC_REPORT_KEY, JSON.stringify(report), now())
      .catch(() => {});
  }

  async function stop(): Promise<void> {
    const activeServer = server;
    server = null;
    if (activeServer !== null) await activeServer.close();
    const activeDiscovery = discovery;
    discovery = null;
    if (activeDiscovery !== null) await activeDiscovery.close();
  }

  /** The owner left the screen during a sync: close the receiver now that the sync settled. */
  async function settleAutoClose(): Promise<void> {
    if (!autoClose) return;
    autoClose = false;
    if (phase === "done") unseenReport = true;
    phase = "idle";
    progress = null;
    peerActivity = null;
    startedAt = null;
    pendingReplace = null;
    await stop();
  }

  function clearSyncFields(): void {
    progress = null;
    peerActivity = null;
    startedAt = null;
  }

  async function state(): Promise<DeviceSyncState> {
    await ensureReport();
    const devices = await repositories.deviceSync.listDevices();
    const lastSyncAt =
      devices
        .map((row) => row.lastSyncAt)
        .filter((value): value is string => value !== null)
        .sort()
        .at(-1) ?? null;
    let url: string | null = null;
    let codeExpired = false;
    let codeBlocked = false;
    if (server !== null) {
      const lan = pickLanAddress();
      url = lan === null ? server.url : `http://${lan}:${server.port}`;
      const status = server.status();
      codeExpired = status.expired;
      codeBlocked = status.blocked;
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
      startedAt,
      codeExpired,
      codeBlocked,
      peerActivity,
      lastReport,
      unseenReport,
    };
  }

  async function open(): Promise<DeviceSyncState> {
    if (server !== null) return state();
    const device = await localDevice();
    const started = await startDeviceSyncServer({
      repositories,
      device,
      bind,
      port: options.port ?? 0,
      now,
      ...(options.replaceTimeoutMs === undefined ? {} : { replaceTimeoutMs: options.replaceTimeoutMs }),
      ...(options.lostTimeoutMs === undefined ? {} : { lostTimeoutMs: options.lostTimeoutMs }),
    });
    server = started;
    phase = "waiting";
    message = null;
    result = null;
    pendingReplace = null;
    clearSyncFields();
    autoClose = false;
    unseenReport = false;
    started.onEvent((event) => {
      if (event.kind === "pending-replace") {
        pendingReplace = { deviceId: event.deviceId, deviceName: event.deviceName };
        result = null;
        message = null;
        unseenReport = false;
        phase = "waiting";
      } else if (event.kind === "progress") {
        if (phase !== "syncing") {
          result = null;
          message = null;
          unseenReport = false;
          peerActivity = null;
          startedAt = now().toISOString();
          phase = "syncing";
        }
        progress = event.progress;
      } else if (event.kind === "peer-progress") {
        peerActivity = event.progress;
      } else if (event.kind === "done") {
        pendingReplace = null;
        clearSyncFields();
        result = event.report;
        saveReport(event.report);
        phase = "done";
        void settleAutoClose();
      } else if (event.kind === "failed") {
        pendingReplace = null;
        clearSyncFields();
        result = null;
        message = event.message;
        phase = "error";
        void settleAutoClose();
      } else if (event.kind === "lost") {
        pendingReplace = null;
        clearSyncFields();
        result = null;
        message = "Связь с телефоном потеряна — телефон больше не отвечает";
        phase = "waiting";
        void settleAutoClose();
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
  }

  async function close(): Promise<DeviceSyncState> {
    autoClose = false;
    await stop();
    phase = "idle";
    message = null;
    result = null;
    pendingReplace = null;
    clearSyncFields();
    unseenReport = false;
    return state();
  }

  async function leave(): Promise<DeviceSyncState> {
    if (server !== null && server.isBusy()) {
      autoClose = true;
      return state();
    }
    return close();
  }

  async function forget(id: string): Promise<DeviceSyncState> {
    await repositories.deviceSync.removeDevice(id);
    if (pendingReplace?.deviceId === id) pendingReplace = null;
    return state();
  }

  async function answerReplace(accept: boolean): Promise<DeviceSyncState> {
    server?.answerReplace(accept);
    pendingReplace = null;
    message = accept ? "Замена данных подтверждена" : "Замена данных отклонена";
    return state();
  }

  async function newCode(): Promise<DeviceSyncState> {
    if (server !== null) {
      server.newCode();
      message = null;
    }
    return state();
  }

  async function acknowledge(): Promise<DeviceSyncState> {
    unseenReport = false;
    return state();
  }

  function isSyncing(): boolean {
    return server?.isBusy() ?? false;
  }

  async function closeServer(): Promise<void> {
    autoClose = false;
    await stop();
  }

  return {
    state,
    open,
    close,
    forget,
    answerReplace,
    newCode,
    acknowledge,
    leave,
    isSyncing,
    closeServer,
  };
}
