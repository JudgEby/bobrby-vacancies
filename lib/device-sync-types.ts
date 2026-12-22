import type {
  DevicePlatform,
  SyncPhase,
  SyncProgress,
  SyncReport,
} from "../core/domain/device-sync";

/** Settings key of the last finished sync report (JSON), kept on both devices. */
export const LAST_SYNC_REPORT_KEY = "last-sync-report";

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
  result: SyncReport | null;
  lastSyncAt: string | null;
  pendingReplace: { deviceId: string; deviceName: string } | null;
  /** Progress of the sync running now, or null between syncs. */
  progress: SyncProgress | null;
  /** When the running sync started (ISO), for «идёт 0:14». */
  startedAt: string | null;
  /** The open code's five minutes have passed. */
  codeExpired: boolean;
  /** Five wrong codes closed pairing until a new code is issued. */
  codeBlocked: boolean;
  /** What the phone reports doing right now, or null. */
  peerActivity: SyncProgress | null;
  /** The last finished report saved in settings, or null. */
  lastReport: SyncReport | null;
  /** A sync finished after the owner left the screen: the sidebar shows the result once. */
  unseenReport: boolean;
}

export type SyncMode = "merge" | "server-source" | "client-source";

/** How the sync screen styles the guest's `message`: a calm note, a warning or an error. */
export type DeviceSyncMessageTone = "info" | "warning" | "error";

export interface DiscoveredComputer {
  address: string;
  port: number;
  name: string;
  protocol: number;
  /** The desktop's device id, when the pong carries it. */
  id?: string;
}

/** What the phone tells about the computer while a sync runs. */
export interface SyncPeerActivity {
  phase: SyncPhase;
  progress: SyncProgress | null;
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
  result: SyncReport | null;
  message: string | null;
  /** The tone that belongs to `message`; null when there is no message. */
  messageTone: DeviceSyncMessageTone | null;
  /** When the running sync started (ISO). */
  startedAt: string | null;
  /** What the computer reports doing now (from `GET /status`). */
  peerActivity: SyncProgress | null;
  /** The computer's own phase from `GET /status`. */
  serverPhase: SyncPhase | null;
  /** The last finished report saved in settings, or null. */
  lastReport: SyncReport | null;
  /** The saved computer address, offered again after the pairing was lost. */
  prefillAddress: string | null;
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
  /** Issues a fresh six-digit code without closing the receiver. */
  newCode(): Promise<DeviceSyncState>;
  /** Clears the «finished while away» result shown in the sidebar. */
  acknowledge(): Promise<DeviceSyncState>;
  /** Leaving the screen: keeps a running sync going and closes the receiver once it settles. */
  leave(): Promise<DeviceSyncState>;
  isSyncing(): boolean;
  closeServer(): Promise<void>;
}
