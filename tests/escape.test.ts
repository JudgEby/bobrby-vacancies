import { describe, expect, it, vi } from "vitest";

import { keepDialogOpen } from "../app/_ui/escape";

describe("keepDialogOpen", () => {
  it("cancels the dialog's Escape event so the question stays open", () => {
    const event = { preventDefault: vi.fn() };
    keepDialogOpen(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });
});
