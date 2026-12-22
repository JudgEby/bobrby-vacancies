import { describe, expect, it } from "vitest";

import { shouldAutoStart, type AutoStartInput } from "../lib/sync-auto-start";

function input(overrides: Partial<AutoStartInput> = {}): AutoStartInput {
  return {
    alreadyStarted: false,
    running: false,
    autoSyncDue: true,
    autoStartBlocked: false,
    startNow: false,
    ...overrides,
  };
}

describe("shouldAutoStart", () => {
  it("starts by itself when the crawl is due and nothing holds it", () => {
    expect(shouldAutoStart(input())).toBe(true);
  });

  it("holds the crawl while the first-run question waits or a sync was chosen", () => {
    expect(shouldAutoStart(input({ autoStartBlocked: true }))).toBe(false);
    expect(shouldAutoStart(input({ autoSyncDue: false, autoStartBlocked: true }))).toBe(false);
  });

  it("starts at once after «Обновить сейчас», even with the automatic switch off", () => {
    expect(shouldAutoStart(input({ autoSyncDue: false, startNow: true }))).toBe(true);
  });

  it("never starts twice in one page load or while a crawl holds the lock", () => {
    expect(shouldAutoStart(input({ alreadyStarted: true }))).toBe(false);
    expect(shouldAutoStart(input({ running: true }))).toBe(false);
    expect(shouldAutoStart(input({ startNow: true, alreadyStarted: true }))).toBe(false);
    expect(shouldAutoStart(input({ startNow: true, running: true }))).toBe(false);
  });

  it("does not start when the server did not say it is due", () => {
    expect(shouldAutoStart(input({ autoSyncDue: false }))).toBe(false);
  });
});
