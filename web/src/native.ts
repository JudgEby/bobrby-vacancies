import { createNativeActionsBridge } from "@/adapters/capacitor/actions-native";
import { bootCapacitorClient } from "@/adapters/capacitor/boot";
import type { CapacitorUpdater } from "@/adapters/capacitor/updater";
import type { BobrbyUpdaterBridge } from "@/lib/update-types";

import type { NativeRuntime } from "./client-choice";

/**
 * Installs the Android update bridge on the window before React renders, so
 * the shared sidebar's update buttons and dialog find it on their first render,
 * and starts the same silent startup check the desktop main process runs.
 */
export function publishUpdater(
  updater: CapacitorUpdater | undefined,
  win: { bobrbyUpdater?: BobrbyUpdaterBridge },
): void {
  if (updater === undefined) return;
  win.bobrbyUpdater = updater;
  updater.startSilentCheck();
}

/**
 * The Capacitor boot path. Loaded only through a dynamic import when
 * `Capacitor.isNativePlatform()` is true, so the browser bundle never carries
 * the SQLite, filesystem or OCR plugin code.
 */
export async function bootNative(): Promise<NativeRuntime> {
  const booted = await bootCapacitorClient();
  publishUpdater(booted.updater, window);
  return {
    client: booted.client,
    subscribeResume: booted.subscribeResume,
    deviceSyncRole: "guest",
    guestSyncBridge: booted.deviceSync,
    actions: createNativeActionsBridge(),
  };
}
