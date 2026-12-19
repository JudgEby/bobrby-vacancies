import { describe, expect, it } from "vitest";

import {
  MigrationError,
  SchemaTooNewError,
  backupFileName,
} from "../core/domain/migrations";
import type { StoragePort } from "../core/ports/storage";

describe("core migration helpers", () => {
  it("names backups the same way on every platform", () => {
    const now = new Date("2026-12-19T12:34:56.789Z");
    expect(backupFileName("C:\\data\\app.db", 0, 1, now)).toBe(
      "app-v0-to-v1-2026-12-19T12-34-56-789Z.db",
    );
    expect(backupFileName("/var/lib/bobrby/app.db", 1, 2, now)).toBe(
      "app-v1-to-v2-2026-12-19T12-34-56-789Z.db",
    );
    expect(backupFileName("/data/app", 0, 1, now)).toBe("app-v0-to-v1-2026-12-19T12-34-56-789Z");
  });

  it("keeps the Russian messages of the migration errors", () => {
    const tooNew = new SchemaTooNewError(2, 1);
    expect(tooNew.message).toContain("версия схемы 2");
    expect(tooNew.message).toContain("до 1");
    expect(tooNew.found).toBe(2);
    expect(tooNew.supported).toBe(1);

    const failed = new MigrationError("boom", "C:\\data\\backups\\app.db", true);
    expect(failed.message).toBe("boom");
    expect(failed.backupPath).toBe("C:\\data\\backups\\app.db");
    expect(failed.restored).toBe(true);
  });

  it("describes the storage port the migrations depend on", () => {
    const storage: StoragePort = {
      databasePath: async () => "/data/databases/bobrbySQLite.db",
      ensureDir: async (path) => path,
      exists: async () => false,
      restore: async () => {},
    };
    expect(typeof storage.restore).toBe("function");
  });
});
