import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { createNativeDiscovery } from "../adapters/capacitor/discovery";

const ROOT = join(__dirname, "..");
const PLUGIN_PATH = "android/app/src/main/java/by/bobrby/vacancies/BobrbyDiscoveryPlugin.java";

function text(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

describe("Android native discovery plugin", () => {
  it("exists and is registered in MainActivity", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain('@CapacitorPlugin(name = "BobrbyDiscovery")');
    expect(plugin).toMatch(/@PluginMethod\s+public void discover\(final PluginCall call\)/);
    const activity = text("android/app/src/main/java/by/bobrby/vacancies/MainActivity.java");
    expect(activity).toContain("registerPlugin(BobrbyDiscoveryPlugin.class)");
    const manifest = text("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain("android.permission.INTERNET");
  });

  it("allows cleartext HTTP for the home-LAN sync receiver", () => {
    const manifest = text("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:usesCleartextTraffic="true"');
  });

  it("sends the sync ping to the broadcast addresses and parses only pong replies", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toContain('"bobrby-sync:ping"');
    expect(plugin).toContain('"bobrby-sync:pong:"');
    expect(plugin).toContain('"255.255.255.255"');
    expect(plugin).toContain("47812");
    expect(plugin).toContain("getBroadcast()");
    expect(plugin).toContain("setBroadcast(true)");
    expect(plugin).toContain("startsWith(PONG_PREFIX)");
  });

  it("closes the socket in a finally block and answers on the main thread", () => {
    const plugin = text(PLUGIN_PATH);
    expect(plugin).toMatch(/finally\s*\{\s*if \(socket != null\) socket\.close\(\);/);
    expect(plugin).toContain("mainHandler.post");
  });
});

describe("createNativeDiscovery", () => {
  it("returns the computer list from the plugin", async () => {
    const discover = createNativeDiscovery({
      async discover(options) {
        expect(options.timeoutMs).toBe(2000);
        return {
          computers: [
            { address: "192.168.1.5", port: 51823, name: "Мой ПК", protocol: 1 },
            { address: 42 as unknown as string, port: 1, name: "bad", protocol: 1 },
          ],
        };
      },
    });
    expect(await discover()).toEqual([
      { address: "192.168.1.5", port: 51823, name: "Мой ПК", protocol: 1 },
    ]);
  });
});
