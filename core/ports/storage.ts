/**
 * The file side of the database that the migration rule needs: where the live
 * file sits, a folder for the pre-change copy, and putting that copy back when
 * a migration step fails. On Android the implementation goes through a small
 * native storage plugin; tests use a temporary folder.
 */
export interface StoragePort {
  /** Absolute path of the live database file. */
  databasePath(): Promise<string>;
  /** Creates the folder (recursively) when missing and returns its absolute path. */
  ensureDir(path: string): Promise<string>;
  /** Whether a file exists at `path`. */
  exists(path: string): Promise<boolean>;
  /** Copies `from` over `to`, first removing `to-wal` and `to-shm`. */
  restore(from: string, to: string): Promise<void>;
}
