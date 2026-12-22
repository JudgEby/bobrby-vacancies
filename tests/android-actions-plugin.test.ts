import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const PLUGIN_PATH = "android/app/src/main/java/by/bobrby/vacancies/BobrbyActionsPlugin.java";

function text(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

describe("Android native actions plugin", () => {
  it("exists and is registered in MainActivity", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain('@CapacitorPlugin(name = "BobrbyActions")');
    expect(plugin).toMatch(/@PluginMethod\s+public void dial\(final PluginCall call\)/);
    expect(plugin).toMatch(/@PluginMethod\s+public void share\(final PluginCall call\)/);
    const activity = text("android/app/src/main/java/by/bobrby/vacancies/MainActivity.java");
    expect(activity).toContain("registerPlugin(BobrbyActionsPlugin.class)");
  });

  it("opens the dialer prefilled and requests no call permission", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain("Intent.ACTION_DIAL");
    expect(plugin).toContain('Uri.fromParts("tel", number, null)');
    const manifest = text("android/app/src/main/AndroidManifest.xml");
    expect(manifest).not.toContain("android.permission.CALL_PHONE");
  });

  it("opens the share chooser with subject, text and plain-text type", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain("Intent.ACTION_SEND");
    expect(plugin).toContain('"text/plain"');
    expect(plugin).toContain("Intent.EXTRA_SUBJECT");
    expect(plugin).toContain("Intent.EXTRA_TEXT");
    expect(plugin).toContain("Intent.createChooser");
  });

  it("answers on the main thread and reports a missing activity cleanly", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain("Handler(Looper.getMainLooper())");
    expect(plugin).toContain("ActivityNotFoundException");
    expect(plugin).toMatch(/mainHandler\.post/);
    expect(plugin).toContain('"no-dialer"');
    expect(plugin).toContain('"no-share"');
  });

  it("turns any activity launch failure into a status instead of crashing the process", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toMatch(
      /catch \(ActivityNotFoundException[^)]*\)\s*\{\s*call\.resolve\(failure\("no-dialer"\)\);\s*\}\s*catch \(Exception[^)]*\)\s*\{\s*call\.resolve\(failure\("no-dialer"\)\);/,
    );
    expect(plugin).toMatch(
      /catch \(ActivityNotFoundException[^)]*\)\s*\{\s*call\.resolve\(failure\("no-share"\)\);\s*\}\s*catch \(Exception[^)]*\)\s*\{\s*call\.resolve\(failure\("no-share"\)\);/,
    );
  });
});
