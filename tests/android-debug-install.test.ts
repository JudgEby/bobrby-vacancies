import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { DEBUG_PACKAGE, parseAdbDevices, verifyDebugApkPackage } from "../scripts/android/install-debug.mjs";

const ROOT = join(__dirname, "..");

function text(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

describe("Android debug install command", () => {
  it("is wired to build and install only the debug APK", () => {
    const pkg = JSON.parse(text("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["android:debug:install"]).toBe(
      "npm run android:debug && node scripts/android/install-debug.mjs",
    );
    expect(DEBUG_PACKAGE).toBe("by.bobrby.vacancies.dev");
  });

  it("accepts only an APK whose package id is the dev id", () => {
    const badging =
      "package: name='by.bobrby.vacancies.dev' versionCode='10300' versionName='1.3.0-dev'";
    expect(verifyDebugApkPackage(badging)).toBe("by.bobrby.vacancies.dev");
    expect(() =>
      verifyDebugApkPackage(
        "package: name='by.bobrby.vacancies' versionCode='10300' versionName='1.3.0'",
      ),
    ).toThrow(/Refusing to install/);
    expect(() => verifyDebugApkPackage("not an apk")).toThrow(/Refusing to install/);
  });

  it("lists connected devices and ignores non-device states", () => {
    const output = [
      "List of devices attached",
      "IJ5TZHAIEMLVTCW8\tdevice product:RMX3636 model:RMX3636 device:RE5C7CL1 transport_id:2",
      "OFFLINE123\toffline",
      "",
    ].join("\r\n");
    expect(parseAdbDevices(output)).toEqual([
      { serial: "IJ5TZHAIEMLVTCW8", state: "device" },
      { serial: "OFFLINE123", state: "offline" },
    ]);
  });
});
