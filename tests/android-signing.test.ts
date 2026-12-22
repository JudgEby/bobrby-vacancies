import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");

function text(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

describe("Android release signing configuration", () => {
  const gradle = text("android/app/build.gradle");

  it("reads every signing input from the BOBRBY_ANDROID_* environment variables", () => {
    for (const name of [
      "BOBRBY_ANDROID_KEYSTORE",
      "BOBRBY_ANDROID_KEYSTORE_PASSWORD",
      "BOBRBY_ANDROID_KEY_ALIAS",
      "BOBRBY_ANDROID_KEY_PASSWORD",
    ]) {
      expect(gradle).toContain(name);
    }
    expect(gradle).toContain("System.getenv");
    expect(gradle).toContain("signingConfigs");
    expect(gradle).toContain("signingConfig signingConfigs.release");
  });

  it("fails a release build missing a variable with a message naming it", () => {
    expect(gradle).toContain("GradleException");
    expect(gradle).toContain("missing: ");
    expect(gradle).toMatch(/taskGraph\.whenReady/);
    expect(gradle).toMatch(/assembleRelease|Release/);
  });

  it("derives versionName and versionCode from package.json", () => {
    expect(gradle).toContain("../package.json");
    expect(gradle).toContain("versionName packageJson.version");
    expect(gradle).toMatch(/versionCode appVersionCode/);
    expect(gradle).toMatch(/10000/);
  });

  it("keeps the application id fixed and commits no key material", () => {
    expect(gradle).toContain('applicationId "by.bobrby.vacancies"');
    expect(gradle).not.toContain("storePassword \"");
    expect(gradle).not.toContain("keyPassword \"");
    expect(gradle).not.toContain("release.keystore");

    const tracked = spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" });
    const keys = tracked.stdout
      .split(/\r?\n/)
      .filter((file) => /\.(jks|keystore)$/i.test(file));
    expect(keys).toEqual([]);
  });

  it("keeps the keystore path and file name out of every tracked file", () => {
    const tracked = spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" });
    const offenders: string[] = [];
    for (const file of tracked.stdout.split(/\r?\n/).filter(Boolean)) {
      if (/\.(png|webp|jpg|jks|keystore|apk)$/i.test(file)) continue;
      if (file === "tests/android-signing.test.ts") continue;
      let content: string;
      try {
        content = readFileSync(join(ROOT, file), "utf8");
      } catch {
        continue;
      }
      if (/release\.keystore|\.config[\\/]bobrby-vacancies/.test(content)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("builds debug as a separate dev app while release keeps the production id and version", () => {
    expect(gradle).toMatch(
      /debug\s*\{[^}]*applicationIdSuffix\s+"\.dev"[^}]*versionNameSuffix\s+"-dev"[^}]*\}/s,
    );
    const debugStrings = text("android/app/src/debug/res/values/strings.xml");
    expect(debugStrings).toContain(
      '<string name="app_name">Вакансии Бобруйска (разработка)</string>',
    );
    expect(debugStrings).toContain(
      '<string name="title_activity_main">Вакансии Бобруйска (разработка)</string>',
    );
    const mainStrings = text("android/app/src/main/res/values/strings.xml");
    expect(mainStrings).toContain('<string name="app_name">Вакансии Бобруйска</string>');
    expect(mainStrings).toContain(
      '<string name="title_activity_main">Вакансии Бобруйска</string>',
    );
  });

  it("ships the Android Gradle wrapper script and package scripts", () => {
    const pkg = JSON.parse(text("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["android:sync"]).toBe("npm run web:build && cap sync android");
    expect(pkg.scripts["android:debug"]).toBe("node scripts/android/gradle.mjs assembleDebug");
    expect(pkg.scripts["android:release"]).toBe("node scripts/android/gradle.mjs assembleRelease");
    expect(existsSync(join(ROOT, "scripts/android/gradle.mjs"))).toBe(true);
    const script = text("scripts/android/gradle.mjs");
    expect(script).toContain("gradlew.bat");
    expect(script).toContain("gradlew");
    expect(script).toContain("stdio: \"inherit\"");
  });
});
