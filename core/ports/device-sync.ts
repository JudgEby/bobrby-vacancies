import type {
  ApplySummary,
  ContactImageRow,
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

export interface BuildOwnerPackageOptions {
  device: DeviceInfo;
  /** External ids of vacancies the peer lacks; their stubs travel with the package. */
  onlyStubs: string[];
  /** Full real vacancy rows to send; ignored when `full` is true. */
  vacancyIds?: string[];
  /** OCR cache keys to send; ignored when `full` is true. */
  ocrKeys?: { imageHash: string; engine: string }[];
  /** Every row of the owner layer and the catalogue, for replacement. */
  full?: boolean;
  now: Date;
}

/**
 * The owner layer and the catalogue, as the device-sync protocol needs them.
 * The desktop implements it over better-sqlite3, the phone over the SQLite
 * plugin; `applyOwnerPackage` and `applyImages` are one transaction each on both.
 */
export interface DeviceSyncRepository {
  readInventory(): Promise<SyncInventory>;
  buildOwnerPackage(options: BuildOwnerPackageOptions): Promise<OwnerPackage>;
  /**
   * Merges the package into the local database, catalogue first, owner layer
   * second. With `replace`, wipes both groups and the undo strip first, then
   * inserts without merging.
   */
  applyOwnerPackage(
    pkg: OwnerPackage,
    now: Date,
    options?: { replace?: boolean },
  ): Promise<ApplySummary>;
  /** The stored contact images of the given hashes; unknown hashes are absent. */
  getImages(hashes: string[]): Promise<ContactImageRow[]>;
  /** Inserts missing contact images and never overwrites one; returns how many were inserted. */
  applyImages(images: ContactImageRow[], now: Date): Promise<number>;
  listDevices(): Promise<PairedDevice[]>;
  saveDevice(device: PairedDevice): Promise<void>;
  removeDevice(id: string): Promise<void>;
  touchDevice(id: string, now: Date): Promise<void>;
}
