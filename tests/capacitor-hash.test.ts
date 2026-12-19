import { describe, expect, it } from "vitest";

import { createWebCryptoHash } from "../adapters/capacitor/hash";

describe("capacitor hash adapter", () => {
  it("hashes UTF-8 strings and raw bytes as lowercase SHA-256 hex", async () => {
    const hash = createWebCryptoHash();
    expect(await hash.sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(await hash.sha256Hex(new Uint8Array([1, 2, 3]))).toBe(
      "039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81",
    );
    expect(await hash.sha256Hex("привет")).toBe(
      "e58f1e8c55fa105bdd3f40e5037eb0b039b5998d52c05e6cd98878dd2da5cab2",
    );
  });
});
