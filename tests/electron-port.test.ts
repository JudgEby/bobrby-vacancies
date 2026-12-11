import { createServer } from "node:net";
import { describe, expect, it } from "vitest";

import { pickFreePort } from "../electron/port";

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

describe("pickFreePort", () => {
  it("returns a port that can be bound right away", async () => {
    const port = await pickFreePort();

    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThan(1023);
    await expect(canListen(port)).resolves.toBe(true);
  });

  it("does not return the same port twice in a row", async () => {
    expect(await pickFreePort()).not.toBe(await pickFreePort());
  });
});
