import { describe, expect, it } from "vitest";

import { startupAborted } from "../electron/startup";

describe("startupAborted", () => {
  it("keeps starting while the window is alive and the app is not quitting", () => {
    expect(startupAborted(false, true)).toBe(false);
  });

  it("stops when the app is quitting, even with the window still alive", () => {
    expect(startupAborted(true, true)).toBe(true);
  });

  it("stops when the splash window was closed", () => {
    expect(startupAborted(false, false)).toBe(true);
    expect(startupAborted(true, false)).toBe(true);
  });
});
