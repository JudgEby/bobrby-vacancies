import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const PLUGIN_PATH =
  "android/app/src/main/java/by/bobrby/vacancies/BobrbyUpdaterPlugin.java";

function text(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

describe("Android native updater plugin", () => {
  it("requests the install-packages permission and registers the plugin", () => {
    const manifest = text("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain("android.permission.REQUEST_INSTALL_PACKAGES");

    const activity = text("android/app/src/main/java/by/bobrby/vacancies/MainActivity.java");
    expect(activity).toContain("registerPlugin(BobrbyStoragePlugin.class)");
    expect(activity).toContain("registerPlugin(BobrbyUpdaterPlugin.class)");
  });

  it("exposes the three Capacitor methods matching the TypeScript bridge", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain('@CapacitorPlugin(name = "BobrbyUpdater")');
    expect(plugin).toMatch(/@PluginMethod\s+public void download\(PluginCall call\)/);
    expect(plugin).toMatch(/@PluginMethod\s+public void cancelDownload\(PluginCall call\)/);
    expect(plugin).toMatch(/@PluginMethod\s+public void install\(PluginCall call\)/);
  });

  it("streams the APK to the cache folder while hashing it with SHA-256", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain("MessageDigest");
    expect(plugin).toContain('"SHA-256"');
    expect(plugin).toContain("HttpURLConnection");
    expect(plugin).toContain("getCacheDir");
    expect(plugin).toContain('"updates"');
    expect(plugin).toMatch(/notifyListeners\(\s*"progress"/);
    expect(plugin).toContain("setInstanceFollowRedirects");
    expect(plugin).toMatch(/code.*checksum|"checksum"/);
    expect(plugin).toMatch(/code.*cancelled|"cancelled"/);
    expect(plugin).toMatch(/code.*download|"download"/);
  });

  it("refuses paths outside the cache updates folder and plain unsafe file names", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain("getCanonicalFile");
    expect(plugin).toContain("getCanonicalPath");
    expect(plugin).toContain("getParentFile");
    expect(plugin).toMatch(/matches\(|Pattern\./);
    expect(plugin).toContain('endsWith(".apk")');
  });

  it("asks for the one-time unknown-sources permission and opens the system installer", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain("canRequestPackageInstalls");
    expect(plugin).toContain("Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES");
    expect(plugin).toContain('"package:"');
    expect(plugin).toContain("FileProvider.getUriForFile");
    expect(plugin).toContain(".fileprovider");
    expect(plugin).toContain("Intent.ACTION_VIEW");
    expect(plugin).toContain("application/vnd.android.package-archive");
    expect(plugin).toContain("FLAG_GRANT_READ_URI_PERMISSION");
    expect(plugin).toContain("FLAG_ACTIVITY_NEW_TASK");
    expect(plugin).toContain("ActivityNotFoundException");
    expect(plugin).toContain("Build.VERSION.SDK_INT");
    expect(plugin).toContain("26");
  });

  it("keeps secrets out of the native plugin", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).not.toContain("store" + "Password");
    expect(plugin).not.toContain("release" + ".keystore");
  });
});
