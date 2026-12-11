import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { resolveAppDataDir } from "../electron/data-dir";

describe("resolveAppDataDir", () => {
  it("keeps data in the user's profile for an installed copy", () => {
    expect(
      resolveAppDataDir({
        appData: "C:/Users/u/AppData/Roaming",
        exeDir: "C:/Users/u/AppData/Local/Programs/bobrby",
        hasPortableMarker: false,
      }),
    ).toBe(join("C:/Users/u/AppData/Roaming", "BobrbyVacancies"));
  });

  it("keeps data next to the exe for a portable copy", () => {
    expect(
      resolveAppDataDir({
        appData: "C:/Users/u/AppData/Roaming",
        exeDir: "E:/bobrby",
        hasPortableMarker: true,
      }),
    ).toBe(join("E:/bobrby", "data"));
  });
});
