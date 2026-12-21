import type { ApplySummary, DevicePlatform, SyncProgress } from "../core/domain/device-sync";

/**
 * The device-sync state the desktop window sees over IPC: the receiver is
 * open with a code, or idle; the paired devices; the pending replace request
 * waiting for the owner's answer.
 */
export type DeviceSyncPhase = "idle" | "waiting" | "syncing" | "done" | "error";

export interface DeviceSyncDevice {
  id: string;
  name: string;
  platform: DevicePlatform;
  createdAt: string;
  lastSyncAt: string | null;
}

export interface DeviceSyncState {
  open: boolean;
  code: string | null;
  expiresAt: string | null;
  url: string | null;
  phase: DeviceSyncPhase;
  message: string | null;
  devices: DeviceSyncDevice[];
  result: ApplySummary | null;
  lastSyncAt: string | null;
  pendingReplace: { deviceId: string; deviceName: string } | null;
  /** Progress of the sync running now, or null between syncs. */
  progress: SyncProgress | null;
}

export type SyncMode = "merge" | "server-source" | "client-source";

export interface DiscoveredComputer {
  address: string;
  port: number;
  name: string;
  protocol: number;
  /** The desktop's device id, when the pong carries it. */
  id?: string;
}

export interface DeviceSyncGuestState {
  paired: {
    id: string;
    name: string;
    lastSyncAt: string | null;
    /** True until the first exchange settles: the screen then asks merge or replace. */
    firstSync: boolean;
  } | null;
  discovered: DiscoveredComputer[];
  searching: boolean;
  syncing: boolean;
  waitingForConfirm: boolean;
  progress: SyncProgress | null;
  result: ApplySummary | null;
  warning: string | null;
  message: string | null;
}

/** The phone side of the device sync, as the shared screen sees it. */
export interface DeviceSyncGuestBridge {
  state(): Promise<DeviceSyncGuestState>;
  discover(): Promise<DeviceSyncGuestState>;
  pair(address: string, code: string): Promise<DeviceSyncGuestState>;
  sync(mode?: SyncMode): Promise<DeviceSyncGuestState>;
  forget(): Promise<DeviceSyncGuestState>;
}

/** The device-sync side of the desktop IPC bridge, usable without Electron. */
export interface DesktopDeviceSyncController {
  state(): Promise<DeviceSyncState>;
  open(): Promise<DeviceSyncState>;
  close(): Promise<DeviceSyncState>;
  forget(id: string): Promise<DeviceSyncState>;
  answerReplace(accept: boolean): Promise<DeviceSyncState>;
  closeServer(): Promise<void>;
}
