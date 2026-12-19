/**
 * Platform-neutral pieces of the schema migration rule: the two error types the
 * owner can see and the backup file name. Both the desktop `lib/migrations.ts`
 * and the Android `adapters/capacitor/migrations.ts` use these, so the wording
 * and the backup names never drift apart.
 */

/** The database was made by a newer version of the program than this one. */
export class SchemaTooNewError extends Error {
  constructor(
    public readonly found: number,
    public readonly supported: number,
  ) {
    super(
      `База данных создана более новой версией программы (версия схемы ${found}, ` +
        `эта программа понимает до ${supported}). Данные не изменены. ` +
        `Установите новую версию программы и откройте её снова.`,
    );
    this.name = "SchemaTooNewError";
  }
}

/** A migration could not finish; when a backup existed the database was restored from it. */
export class MigrationError extends Error {
  constructor(
    message: string,
    public readonly backupPath: string | null,
    public readonly restored: boolean,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "MigrationError";
  }
}

function backupStamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-");
}

function baseNameOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut === -1 ? path : path.slice(cut + 1);
}

/**
 * `<app>-v<from>-to-v<to>-<stamp>.db`, made unique if two opens share a
 * millisecond. Pure string handling so the browser bundle does not need `node:path`.
 */
export function backupFileName(
  databasePath: string,
  fromVersion: number,
  toVersion: number,
  now: Date,
): string {
  const base = baseNameOf(databasePath);
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot) : "";
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return `${stem}-v${fromVersion}-to-v${toVersion}-${backupStamp(now)}${ext}`;
}
