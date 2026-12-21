import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import config from "../capacitor.config";

const ROOT = join(__dirname, "..");

function text(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

describe("Capacitor Android configuration", () => {
  it("fixes the application id, the web folder and the https scheme", () => {
    expect(config.appId).toBe("by.bobrby.vacancies");
    expect(config.appName).toBe("Вакансии Бобруйска");
    expect(config.webDir).toBe("build/web");
    expect((config.server as { androidScheme?: string } | undefined)?.androidScheme).toBe("https");
  });

  it("generates the Android project with the chosen application id and SDK levels", () => {
    const gradle = text("android/app/build.gradle");
    expect(gradle).toContain('applicationId "by.bobrby.vacancies"');
    expect(gradle).toMatch(/minSdkVersion?\s+rootProject\.ext\.minSdkVersion|minSdkVersion\s+24|minSdk\s+24/);
    expect(text("android/variables.gradle")).toMatch(/minSdkVersion\s*=\s*24/);
    expect(text("android/variables.gradle")).toMatch(/compileSdkVersion\s*=\s*36/);
    expect(text("android/variables.gradle")).toMatch(/targetSdkVersion\s*=\s*36/);
  });

  it("points Gradle at the JDK 21 build toolchain", () => {
    expect(text("android/gradle.properties")).toMatch(
      /org\.gradle\.java\.home=.*\.jdks[\\/]jdk-21/,
    );
  });

  it("disables the SQLite plugin's unused encryption so a fresh install opens without the keystore", () => {
    const plugins = (config as {
      plugins?: { CapacitorSQLite?: { androidIsEncryption?: boolean } };
    }).plugins;
    expect(plugins?.CapacitorSQLite?.androidIsEncryption).toBe(false);
  });

  it("opts out of Android backup and device transfer so the local database never leaves the phone", () => {
    const manifest = text("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toMatch(/android:allowBackup="false"/);
    expect(manifest).toMatch(/android:fullBackupContent="false"/);
    expect(manifest).toMatch(/android:dataExtractionRules="@xml\/data_extraction_rules"/);
    const rules = text("android/app/src/main/res/xml/data_extraction_rules.xml");
    const keepOut = ["root", "file", "database", "sharedpref", "external"];
    for (const domain of keepOut) {
      expect(rules.split(`<exclude domain="${domain}" path="." />`).length - 1).toBe(2);
    }
    expect(rules).toContain("<cloud-backup>");
    expect(rules).toContain("<device-transfer>");
  });

  it("wires the asset copy into the web build", () => {
    const pkg = JSON.parse(text("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["web:assets"]).toBe("node scripts/web-assets.mjs");
    expect(pkg.scripts["web:build"]).toBe(
      "node scripts/web-assets.mjs && vite build --config vite.config.mts",
    );
  });
});
