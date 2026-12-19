import { bootCapacitorClient } from "@/adapters/capacitor/boot";

import type { NativeRuntime } from "./client-choice";

/**
 * The Capacitor boot path. Loaded only through a dynamic import when
 * `Capacitor.isNativePlatform()` is true, so the browser bundle never carries
 * the SQLite, filesystem or OCR plugin code.
 */
export async function bootNative(): Promise<NativeRuntime> {
  const booted = await bootCapacitorClient();
  return { client: booted.client, subscribeResume: booted.subscribeResume };
}
