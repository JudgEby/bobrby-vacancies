import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Copies the signed Android release APK into the release folder under the
 * versioned asset name `Bobrby-Vacancies-<version>-android.apk`, next to the
 * Windows installer and portable zip. Refuses a missing or empty build.
 */
export function apkSourcePath(root) {
  return join(root, "android", "app", "build", "outputs", "apk", "release", "app-release.apk");
}

export function apkArtifactPath(root, version) {
  return join(root, "build", "desktop", "release", `Bobrby-Vacancies-${version}-android.apk`);
}

export function collectReleaseApk(root, version) {
  const source = apkSourcePath(root);
  if (!existsSync(source)) throw new Error(`release APK not found: ${source}`);
  const info = statSync(source);
  if (!info.isFile() || info.size === 0) throw new Error(`release APK is empty: ${source}`);
  const destination = apkArtifactPath(root, version);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
  return destination;
}

function main() {
  const version = process.argv[2];
  if (!version) {
    console.error("release: usage: collect-apk.mjs <version>");
    process.exit(1);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  try {
    const destination = collectReleaseApk(root, version);
    console.log(`release: collected ${destination}`);
  } catch (error) {
    console.error(`release: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
