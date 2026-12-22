import { describe, expect, it } from "vitest";

import { pluralVacancies } from "../core/domain/format";
import {
  PAGE_SIZE,
  parseLimit,
  parseOffset,
  resolveShown,
} from "../core/domain/list-paging";
import { normaliseSearchText, parseSearchQuery } from "../core/domain/search";
import { parseTextScale } from "../core/domain/settings";
import {
  AUTO_SYNC_INTERVAL_HOURS,
  AUTO_SYNC_RETRY_MINUTES,
  holdsLock,
  isAutoSyncDue,
} from "../core/domain/sync";
import { DEFAULT_TAB, resolveTab, TAB_LABEL, TAB_ORDER } from "../core/domain/tabs";
import { normaliseTagName, sortTags, TAG_COLORS, tagNameKey } from "../core/domain/tags";

describe("core domain rules", () => {
  it("declines Russian vacancies like the screen always did", () => {
    expect(pluralVacancies(0)).toBe("0 вакансий");
    expect(pluralVacancies(1)).toBe("1 вакансия");
    expect(pluralVacancies(3)).toBe("3 вакансии");
    expect(pluralVacancies(11)).toBe("11 вакансий");
    expect(pluralVacancies(21)).toBe("21 вакансия");
  });

  it("folds search text and caps a typed query", () => {
    expect(normaliseSearchText("  Ёлка   Грузчик ")).toBe("елка грузчик");
    expect(parseSearchQuery("  ")).toBeNull();
    expect(parseSearchQuery("Грузчик")).toBe("Грузчик");
    expect(parseSearchQuery("x".repeat(200))).toHaveLength(100);
  });

  it("resolves an unknown tab to the default one", () => {
    expect(resolveTab("favorite")).toBe("favorite");
    expect(resolveTab("no-such-tab")).toBe(DEFAULT_TAB);
    expect(TAB_ORDER).toContain("unmarked");
    expect(TAB_LABEL.archived).toBe("Архивные");
  });

  it("parses paging parameters and clamps a deep shown value", () => {
    expect(parseOffset(null)).toBe(0);
    expect(parseOffset("-1")).toBeNull();
    expect(parseLimit("9999")).toBe(200);
    expect(parseLimit("0")).toBeNull();
    expect(resolveShown("999999", 70)).toBe(70);
    expect(resolveShown("junk", 300)).toBe(PAGE_SIZE);
  });

  it("accepts only the slider grid for text scale", () => {
    expect(parseTextScale("120")).toBe(120);
    expect(parseTextScale("107")).toBeNull();
    expect(parseTextScale(null)).toBeNull();
  });

  it("recognises a live lock and when the automatic crawl is due", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const minute = 60 * 1000;
    const hour = 60 * minute;
    const live = { heartbeatAt: new Date(now.getTime() - 5 * minute).toISOString() };
    const dead = { heartbeatAt: new Date(now.getTime() - 31 * minute).toISOString() };
    expect(holdsLock(live, now)).toBe(true);
    expect(holdsLock(dead, now)).toBe(false);

    const fresh = { finishedAt: new Date(now.getTime() - 1 * hour).toISOString() };
    const old = { finishedAt: new Date(now.getTime() - (AUTO_SYNC_INTERVAL_HOURS + 1) * hour).toISOString() };
    const recentFail = { finishedAt: new Date(now.getTime() - (AUTO_SYNC_RETRY_MINUTES - 1) * minute).toISOString() };

    expect(isAutoSyncDue({ enabled: false, current: null, newest: null, lastCompleted: null, lastSyncedAt: null }, now)).toBe(false);
    expect(isAutoSyncDue({ enabled: true, current: live, newest: null, lastCompleted: null, lastSyncedAt: null }, now)).toBe(false);
    expect(isAutoSyncDue({ enabled: true, current: dead, newest: recentFail, lastCompleted: fresh, lastSyncedAt: null }, now)).toBe(false);
    expect(isAutoSyncDue({ enabled: true, current: null, newest: fresh, lastCompleted: fresh, lastSyncedAt: null }, now)).toBe(false);
    expect(isAutoSyncDue({ enabled: true, current: null, newest: old, lastCompleted: old, lastSyncedAt: null }, now)).toBe(true);
    expect(isAutoSyncDue({ enabled: true, current: null, newest: null, lastCompleted: null, lastSyncedAt: null }, now)).toBe(true);

    const syncedFresh = new Date(now.getTime() - 1 * hour).toISOString();
    const syncedOld = new Date(now.getTime() - (AUTO_SYNC_INTERVAL_HOURS + 1) * hour).toISOString();
    expect(isAutoSyncDue({ enabled: true, current: null, newest: null, lastCompleted: null, lastSyncedAt: syncedFresh }, now)).toBe(false);
    expect(isAutoSyncDue({ enabled: true, current: null, newest: null, lastCompleted: null, lastSyncedAt: syncedOld }, now)).toBe(true);
    expect(isAutoSyncDue({ enabled: true, current: null, newest: null, lastCompleted: { finishedAt: old.finishedAt }, lastSyncedAt: syncedFresh }, now)).toBe(false);
    expect(isAutoSyncDue({ enabled: true, current: null, newest: null, lastCompleted: fresh, lastSyncedAt: syncedOld }, now)).toBe(false);
  });

  it("keeps the tag rules and palette in the shared core", () => {
    expect(TAG_COLORS).toContain("green");
    expect(normaliseTagName("  Доставка   еды ")).toBe("Доставка еды");
    expect(tagNameKey("Ёлка")).toBe(tagNameKey("елка"));
    expect(sortTags([{ name: "Яблоко" }, { name: "Абрикос" }]).map((tag) => tag.name)).toEqual([
      "Абрикос",
      "Яблоко",
    ]);
  });
});
