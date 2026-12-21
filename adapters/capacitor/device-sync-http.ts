import { CapacitorHttp } from "@capacitor/core";

import type { DeviceSyncHttp } from "./device-sync-client";

/** The native HTTP plugin surface the device-sync client uses. */
export interface NativeSyncHttpPlugin {
  request(options: {
    url: string;
    method: "GET" | "POST";
    headers?: Record<string, string>;
    data?: unknown;
    connectTimeout?: number;
    readTimeout?: number;
    responseType?: "json" | "text" | "blob" | "arraybuffer";
  }): Promise<{ status: number; data: unknown }>;
}

/**
 * CapacitorHttp as the device-sync transport: Android's own HTTP stack, JSON
 * bodies in and out, with the timeouts the client passes.
 */
export function createCapacitorDeviceSyncHttp(
  plugin: NativeSyncHttpPlugin = CapacitorHttp,
): DeviceSyncHttp {
  return {
    async request(options) {
      const response = await plugin.request({
        url: options.url,
        method: options.method,
        headers: options.headers,
        ...(options.data === undefined ? {} : { data: options.data }),
        connectTimeout: options.connectTimeout ?? 30_000,
        readTimeout: options.readTimeout ?? 30_000,
        responseType: "json",
      });
      let data = response.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          // Leave a non-JSON answer as it came; the client reports it.
        }
      }
      return { status: response.status, data };
    },
  };
}
