import type {
  ApplySummary,
  DeviceInfo,
  DevicePlatform,
  OwnerPackage,
  SyncInventory,
} from "../domain/device-sync";

/** One paired device, seen from the side that stores the row. */
export interface PairedDevice {
  id: string;
  name: string;
  platform: DevicePlatform;
  /**
   * The desktop stores `sha256(token)`; the phone stores the token itself.
   * Neither ever stores the other side's plain token where the desktop can leak it.
   */
  tokenHash: string | null;
  createdAt: string;
  lastSyncAt: string | null;
}

/**
 * The owner layer and the catalogue inventory, as the device-sync protocol
 * needs them. The desktop implements it over better-sqlite3, the phone over the
 * SQLite plugin; `applyOwnerPackage` is one transaction on both.
 */
export interface DeviceSyncRepository {
  readInventory(): Promise<SyncInventory>;
  buildOwnerPackage(options: {
    device: DeviceInfo;
    /** External ids of vacancies the peer lacks; their stubs travel with the package. */
    onlyStubs: string[];
    now: Date;
  }): Promise<OwnerPackage>;
  /**
   * Merges the package into the local database. With `replace`, wipes the
   * owner layer and the undo strip first, then inserts without merging.
   */
  applyOwnerPackage(
    pkg: OwnerPackage,
    now: Date,
    options?: { replace?: boolean },
  ): Promise<ApplySummary>;
  listDevices(): Promise<PairedDevice[]>;
  saveDevice(device: PairedDevice): Promise<void>;
  removeDevice(id: string): Promise<void>;
  touchDevice(id: string, now: Date): Promise<void>;
}
