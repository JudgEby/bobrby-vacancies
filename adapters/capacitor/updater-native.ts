import { registerPlugin } from "@capacitor/core";

/** Progress of one native APK download: bytes received and the total known so far. */
export interface UpdaterProgressEvent {
  received: number;
  total: number;
}

export interface UpdaterDownloadResult {
  ok: boolean;
  path?: string;
  bytes?: number;
  code?: "cancelled" | "checksum" | "download";
  detail?: string;
}

export interface UpdaterInstallResult {
  ok: boolean;
  code?: "permission" | "launch" | "missing";
  detail?: string;
}

/**
 * The native `BobrbyUpdaterPlugin` surface: stream the APK into the app's
 * cache while hashing it, cancel that download, and hand a verified file to
 * Android's package installer.
 */
export interface BobrbyUpdaterNative {
  download(options: {
    url: string;
    sha256: string;
    name: string;
    totalBytes: number;
  }): Promise<UpdaterDownloadResult>;
  cancelDownload(): Promise<void>;
  install(options: { path: string }): Promise<UpdaterInstallResult>;
  addListener(
    eventName: "progress",
    listener: (event: UpdaterProgressEvent) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

export function createNativeUpdaterBridge(): BobrbyUpdaterNative {
  return registerPlugin<BobrbyUpdaterNative>("BobrbyUpdater");
}
