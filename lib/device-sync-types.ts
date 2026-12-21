import type { ApplySummary, DevicePlatform } from "../core/domain/device-sync";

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
