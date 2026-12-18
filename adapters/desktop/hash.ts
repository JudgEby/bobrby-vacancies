import { createHash } from "node:crypto";

import type { HashPort } from "../../core/ports/hash";

/** The desktop SHA-256 through Node's synchronous crypto module. */
export function createNodeHash(): HashPort {
  return {
    async sha256Hex(input: string | Uint8Array): Promise<string> {
      return createHash("sha256").update(input).digest("hex");
    },
  };
}
