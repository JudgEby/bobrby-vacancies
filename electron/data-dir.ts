import { join } from "node:path";

/**
 * Where the program keeps the database and the crawl log.
 *
 * An installed copy must survive uninstalling and reinstalling, so its data
 * lives in the user's roaming profile, outside the program folder. A portable
 * copy is expected to carry its data on the same stick or in the same folder —
 * otherwise "portable" would mean "leaves files in the profile" — so a marker
 * file next to the exe switches the folder to `data/` beside it.
 */
export interface AppDataDirInput {
  /** `app.getPath("appData")`, e.g. `C:\Users\me\AppData\Roaming`. */
  appData: string;
  /** The folder that holds the exe. */
  exeDir: string;
  /** A `portable.marker` file sits next to the exe. */
  hasPortableMarker: boolean;
}

export function resolveAppDataDir(input: AppDataDirInput): string {
  return input.hasPortableMarker
    ? join(input.exeDir, "data")
    : join(input.appData, "BobrbyVacancies");
}
