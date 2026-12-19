import type { HashPort } from "../../core/ports/hash";

/**
 * SHA-256 through WebCrypto, available in the Android WebView on the local
 * https origin. Same lower-case hex output as the desktop `crypto` adapter.
 */
export function createWebCryptoHash(subtle: SubtleCrypto = crypto.subtle): HashPort {
  return {
    async sha256Hex(input: string | Uint8Array): Promise<string> {
      const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
      const digest = await subtle.digest("SHA-256", data as unknown as BufferSource);
      let hex = "";
      for (const byte of new Uint8Array(digest)) {
        hex += byte.toString(16).padStart(2, "0");
      }
      return hex;
    },
  };
}
