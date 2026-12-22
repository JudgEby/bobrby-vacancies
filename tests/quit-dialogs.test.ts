import { describe, expect, it } from "vitest";

import { quitDialogs } from "../electron/quit-dialogs";

describe("quitDialogs", () => {
  it("lists nothing when neither a crawl nor a sync runs", () => {
    expect(quitDialogs({ crawl: false, sync: false })).toEqual([]);
  });

  it("names the crawl warning first and the sync warning second", () => {
    const both = quitDialogs({ crawl: true, sync: true });
    expect(both.map((dialog) => dialog.kind)).toEqual(["crawl", "sync"]);
    expect(both[0]?.message).toBe("Идёт сбор вакансий");
    expect(both[1]).toMatchObject({
      kind: "sync",
      message: "Идёт синхронизация с телефоном",
      buttons: ["Закрыть программу", "Отмена"],
      defaultId: 1,
      cancelId: 1,
    });
    expect(both[1]?.detail).toContain("синхронизация прервётся");
  });

  it("returns only the sync warning when only a sync runs", () => {
    const dialogs = quitDialogs({ crawl: false, sync: true });
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]?.kind).toBe("sync");
  });
});
