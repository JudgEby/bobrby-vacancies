import type { AppDataClient } from "@/app/_data/app-data";

/** What the app needs from its platform at boot: the data client and resume notifications. */
export interface NativeRuntime {
  client: AppDataClient;
  subscribeResume(handler: () => void): () => void;
}

/**
 * Picks the runtime: on Capacitor the Android boot (database, migrations,
 * reconciliation) runs; in a plain browser the HTTP client keeps working. A
 * failed native boot rejects — the app shows the error rather than silently
 * trying to reach a server that is not there.
 */
export async function chooseRuntime(
  isNative: boolean,
  bootNative: () => Promise<NativeRuntime>,
  http: NativeRuntime,
): Promise<NativeRuntime> {
  return isNative ? bootNative() : http;
}
