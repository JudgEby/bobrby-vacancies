import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { prepareVacancy } from "../../core/domain/cards";
import { TagNameTakenError, TagNotFoundError, UnknownVacancyError } from "../../core/domain/errors";
import type { VacancyCard } from "../../core/domain/types";
import type { Repositories } from "../../core/ports/repositories";
import { SyncLockedError } from "../../core/domain/sync";
import { makeCard } from "./card";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_2_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const phoneImage = {
  kind: "phone" as const,
  operator: "velcom",
  src: `data: image/png;base64,${PNG_BASE64}`,
  base64: PNG_BASE64,
};

const secondPhoneImage = {
  kind: "phone" as const,
  operator: "mts",
  src: `data: image/png;base64,${PNG_2_BASE64}`,
  base64: PNG_2_BASE64,
};

const emailLink = {
  kind: "email" as const,
  operator: null,
  src: "https://bobr.by/static/mail.png",
  base64: null,
};

const sha256Hex = async (input: string | Uint8Array): Promise<string> =>
  createHash("sha256")
    .update(typeof input === "string" ? input : Buffer.from(input))
    .digest("hex");

export interface ContractDatabase {
  repos: Repositories;
  close: () => Promise<void> | void;
}

/** A factory that opens a fresh repository set for each contract test. */
export type ContractFactory = () => Promise<ContractDatabase> | ContractDatabase;

/**
 * The shared repository contract: everything an adapter must do, exercised
 * only through the public `Repositories` API so any platform can run it.
 */
export function runRepositoryContractTests(label: string, make: ContractFactory): void {
  describe(label, () => {
    let repos: Repositories;
    let close: () => Promise<void> | void;

    const now = new Date("2026-12-10T12:00:00.000Z");

    const prepare = (overrides: Partial<VacancyCard> = {}) =>
      prepareVacancy(makeCard(overrides), sha256Hex);

    beforeEach(async () => {
      const opened = await make();
      repos = opened.repos;
      close = opened.close;
    });

    afterEach(async () => {
      await close();
    });

    it("stores and overwrites settings", async () => {
      expect(await repos.settings.get("auto-sync-enabled")).toBeNull();
      await repos.settings.set("auto-sync-enabled", "1", now);
      expect(await repos.settings.get("auto-sync-enabled")).toBe("1");
      await repos.settings.set(
        "auto-sync-enabled",
        "0",
        new Date("2026-12-10T12:05:00.000Z"),
      );
      expect(await repos.settings.get("auto-sync-enabled")).toBe("0");
    });

    it("upserts a vacancy once and keeps state and OCR text across updates", async () => {
      const card = makeCard({ contacts: [phoneImage, emailLink] });
      const first = await repos.vacancies.upsert(await prepare(card), now);
      expect(first.inserted).toBe(true);
      expect(first.contentUpdated).toBe(false);
      const id = first.id;

      await repos.state.setVacancyState(id, { status: "favorite", note: "call back" }, now);
      const phoneHash = (await prepare(card)).contacts[0].imageHash;
      await repos.ocr.applyContactText(phoneHash, "+375291234567", "+375291234567", true);

      const second = await repos.vacancies.upsert(await prepare(card), now);
      expect(second).toEqual({ id, inserted: false, contentUpdated: false });
      const detail = await repos.vacancies.get(id, now);
      expect(detail?.status).toBe("favorite");
      expect(detail?.note).toBe("call back");
      expect(detail?.contacts[0].value).toBe("+375291234567");

      const changed = await prepare({ ...card, title: "Новый заголовок" });
      const third = await repos.vacancies.upsert(changed, now);
      expect(third).toEqual({ id, inserted: false, contentUpdated: true });
      expect((await repos.vacancies.get(id, now))?.title).toBe("Новый заголовок");
    });

    it("upserts many vacancies in one call and counts inserted and updated", async () => {
      const first = await repos.vacancies.upsertMany(
        [
          await prepare({ externalId: "15_1", contacts: [phoneImage, emailLink] }),
          await prepare({ externalId: "15_2", title: "Грузчик" }),
        ],
        now,
      );
      expect(first).toEqual({ inserted: 2, updated: 0 });
      expect(await repos.vacancies.count("all", now)).toBe(2);

      const later = new Date("2026-12-10T12:05:00.000Z");
      const second = await repos.vacancies.upsertMany(
        [
          await prepare({ externalId: "15_1", contacts: [phoneImage, emailLink] }),
          await prepare({ externalId: "15_2", title: "Грузчик со склада" }),
          await prepare({ externalId: "15_3", title: "Курьер" }),
        ],
        later,
      );
      expect(second).toEqual({ inserted: 1, updated: 2 });
      expect(await repos.vacancies.count("all", later)).toBe(3);
      const listed = await repos.vacancies.list("all", later);
      const byExternal = new Map(listed.map((row) => [row.title, row]));
      expect(byExternal.has("Грузчик со склада")).toBe(true);
      expect(byExternal.has("Курьер")).toBe(true);
    });

    it("treats duplicate cards in a batch like sequential upserts", async () => {
      const first = await prepare({ externalId: "15_1", title: "Первая" });
      const second = await prepare({ externalId: "15_1", title: "Последняя" });
      const result = await repos.vacancies.upsertMany([first, second], now);
      expect(result).toEqual({ inserted: 1, updated: 1 });
      const listed = await repos.vacancies.list("all", now);
      expect(listed).toHaveLength(1);
      expect(listed[0].title).toBe("Последняя");
    });

    it("keeps state, OCR text and stored images when a batch re-saves vacancies", async () => {
      const card = makeCard({ contacts: [phoneImage, emailLink] });
      const prepared = await prepare(card);
      const inserted = await repos.vacancies.upsertMany([prepared], now);
      expect(inserted).toEqual({ inserted: 1, updated: 0 });
      const listed = await repos.vacancies.list("all", now);
      const id = listed[0].id;

      await repos.state.setVacancyState(id, { status: "favorite", note: "перезвонить" }, now);
      const phoneHash = prepared.contacts[0].imageHash;
      await repos.ocr.applyContactText(phoneHash, "+375291234567", "+375 29 123-45-67", true);

      const later = new Date("2026-12-10T12:05:00.000Z");
      const same = await repos.vacancies.upsertMany([prepared], later);
      expect(same).toEqual({ inserted: 0, updated: 1 });
      const unchanged = await repos.vacancies.get(id, later);
      expect(unchanged?.status).toBe("favorite");
      expect(unchanged?.note).toBe("перезвонить");
      expect(unchanged?.contacts[0].value).toBe("+375291234567");
      expect(unchanged?.contacts[0].valueRaw).toBe("+375 29 123-45-67");
      expect(unchanged?.contacts[0].valid).toBe(true);

      const withSecondPhone = { ...card, contacts: [phoneImage, emailLink, secondPhoneImage] };
      const grown = await repos.vacancies.upsertMany([await prepare(withSecondPhone)], later);
      expect(grown).toEqual({ inserted: 0, updated: 1 });
      const detail = await repos.vacancies.get(id, later);
      expect(detail?.contacts.length).toBe(3);
      const phoneRow = detail?.contacts.find((row) => row.imageHash === phoneHash);
      expect(phoneRow?.value).toBe("+375291234567");
      const newRow = detail?.contacts.find((row) => row.operator === "mts");
      expect(newRow?.value).toBeNull();
      expect(newRow?.valid).toBe(false);
      const images = await repos.vacancies.readContactImages([
        phoneHash,
        newRow?.imageHash ?? "missing",
      ]);
      expect(images.get(phoneHash)).toBe(PNG_BASE64);
      expect(images.get(newRow?.imageHash ?? "missing")).toBe(PNG_2_BASE64);
    });

    it("revives a vacancy archived earlier when a batch sees it again", async () => {
      const prepared = await prepare({ externalId: "15_1" });
      await repos.vacancies.upsertMany([prepared], now);
      const [stored] = await repos.vacancies.list("all", now);
      const runStartedAt = new Date("2026-12-10T12:05:00.000Z");
      const later = new Date("2026-12-10T12:10:00.000Z");
      expect(await repos.vacancies.archiveMissing(runStartedAt, later)).toBe(1);
      expect((await repos.vacancies.get(stored.id, later))?.removedAt).not.toBeNull();

      const seenAgain = new Date("2026-12-10T12:15:00.000Z");
      const result = await repos.vacancies.upsertMany([prepared], seenAgain);
      expect(result).toEqual({ inserted: 0, updated: 1 });
      expect((await repos.vacancies.get(stored.id, seenAgain))?.removedAt).toBeNull();
    });

    it("reports whether the base holds any vacancy in any state", async () => {
      expect(await repos.vacancies.hasAny()).toBe(false);
      const stored = await repos.vacancies.upsert(await prepare(makeCard({ externalId: "15_1" })), now);
      await repos.state.setVacancyState(stored.id, { status: "hidden" }, now);
      expect(await repos.vacancies.hasAny()).toBe(true);
    });

    it("lists, counts, searches and filters vacancies by tab and tag", async () => {
      const older = await prepare({ externalId: "15_1", title: "Продавец", unp: "100" });
      const newer = await prepare({
        externalId: "15_2",
        title: "Грузчик",
        publishedAt: "2026-12-10T10:00:00.000Z",
      });
      const first = await repos.vacancies.upsert(older, now);
      await repos.vacancies.upsert(newer, now);

      expect((await repos.vacancies.list("unmarked", now)).length).toBe(2);
      expect(await repos.vacancies.count("unmarked", now)).toBe(2);

      await repos.state.setVacancyState(first.id, { status: "favorite" }, now);
      expect((await repos.vacancies.list("favorite", now)).length).toBe(1);
      expect(await repos.vacancies.count("all", now)).toBe(2);
      expect(await repos.vacancies.count("all", now, "грузчик")).toBe(1);
      expect((await repos.vacancies.list("all", now, { search: "грузчик" })).length).toBe(1);

      const tag = await repos.tags.create("Срочно", "red", now);
      await repos.tags.setVacancyTag(first.id, tag.id, true, now);
      const filter = await repos.vacancies.resolveTagFilter(String(tag.id), undefined);
      expect(filter).toEqual({ ids: [tag.id], mode: "all" });
      expect(await repos.vacancies.count("all", now, null, filter)).toBe(1);
      expect((await repos.vacancies.list("all", now, { filter })).length).toBe(1);
      expect(await repos.vacancies.resolveTagFilter("999", undefined)).toEqual({
        ids: [],
        mode: "all",
      });
      expect(await repos.vacancies.countTagsInTab("all", now)).toEqual([
        { id: tag.id, name: "Срочно", color: "red", count: 1 },
      ]);
      expect(await repos.vacancies.countUntaggedInTab("all", now)).toBe(1);
    });

    it("returns a vacancy detail and the stored contact images", async () => {
      const card = makeCard({ contacts: [phoneImage, emailLink] });
      const prepared = await prepare(card);
      const { id } = await repos.vacancies.upsert(prepared, now);

      const detail = await repos.vacancies.get(id, now);
      expect(detail?.id).toBe(id);
      expect(detail?.descriptionHtml).toBe(card.descriptionHtml);
      expect(detail?.contacts.length).toBe(2);

      const phoneHash = prepared.contacts[0].imageHash;
      const emailHash = prepared.contacts[1].imageHash;
      const images = await repos.vacancies.readContactImages([phoneHash, emailHash, "nope"]);
      expect(images.get(phoneHash)).toBe(PNG_BASE64);
      expect(images.has(emailHash)).toBe(false);
      expect(images.has("nope")).toBe(false);
    });

    it("archives only rows older than the run start and reports vacancy facts", async () => {
      const older = await repos.vacancies.upsert(await prepare({ externalId: "15_1" }), now);
      const runStartedAt = new Date("2026-12-10T12:05:00.000Z");
      const later = new Date("2026-12-10T12:10:00.000Z");
      const newer = await repos.vacancies.upsert(await prepare({ externalId: "15_2" }), later);

      const archived = await repos.vacancies.archiveMissing(
        runStartedAt,
        new Date("2026-12-10T12:15:00.000Z"),
      );
      expect(archived).toBe(1);
      expect((await repos.vacancies.get(older.id, later))?.removedAt).not.toBeNull();
      expect((await repos.vacancies.get(newer.id, later))?.removedAt).toBeNull();

      const facts = await repos.vacancies.getFacts(older.id);
      expect(facts).toEqual({
        title: "Продавец",
        company: "ООО Тест",
        unp: "100000000",
        status: "none",
      });
      expect(await repos.vacancies.getFacts(99999)).toBeNull();
    });

    it("sets status and note independently and rejects an unknown vacancy", async () => {
      const { id } = await repos.vacancies.upsert(await prepare(), now);

      await repos.state.setVacancyState(id, { status: "responded" }, now);
      expect((await repos.vacancies.get(id, now))?.status).toBe("responded");
      expect((await repos.vacancies.get(id, now))?.note).toBeNull();

      await repos.state.setVacancyState(id, { note: "позвонить" }, now);
      expect((await repos.vacancies.get(id, now))?.status).toBe("responded");
      expect((await repos.vacancies.get(id, now))?.note).toBe("позвонить");

      await repos.state.setVacancyState(id, { status: "favorite" }, now);
      expect((await repos.vacancies.get(id, now))?.note).toBe("позвонить");

      await expect(
        repos.state.setVacancyState(99999, { status: "favorite" }, now),
      ).rejects.toBeInstanceOf(UnknownVacancyError);
    });

    it("reads facts and sets statuses for many vacancies in one pass", async () => {
      const first = await repos.vacancies.upsert(
        await prepare({ externalId: "15_1", title: "Продавец" }),
        now,
      );
      const second = await repos.vacancies.upsert(
        await prepare({ externalId: "15_2", title: "Грузчик", unp: "200000000" }),
        now,
      );
      await repos.state.setVacancyState(
        first.id,
        { status: "favorite", note: "перезвонить" },
        now,
      );

      const facts = await repos.vacancies.getFactsMany([first.id, second.id, 99999]);
      expect(facts.size).toBe(2);
      expect(facts.get(first.id)).toEqual({
        title: "Продавец",
        company: "ООО Тест",
        unp: "100000000",
        status: "favorite",
      });
      expect(facts.get(second.id)?.status).toBe("none");
      expect((await repos.vacancies.getFactsMany([])).size).toBe(0);

      const later = new Date("2026-12-10T12:05:00.000Z");
      await repos.state.setVacancyStatusMany([first.id, second.id, 99999], "responded", later);
      expect(await repos.vacancies.get(first.id, later)).toMatchObject({
        status: "responded",
        note: "перезвонить",
      });
      expect(await repos.vacancies.get(second.id, later)).toMatchObject({
        status: "responded",
        note: null,
      });
      await repos.state.setVacancyStatusMany([], "hidden", later);
    });

    it("hides and unhides an employer", async () => {
      expect(await repos.state.getHiddenEmployer("123")).toBeNull();
      await repos.state.hideEmployer("123", "ООО Ромашка", now);
      expect(await repos.state.getHiddenEmployer("123")).toEqual({ company: "ООО Ромашка" });
      expect(await repos.state.unhideEmployer("123")).toBe(1);
      expect(await repos.state.getHiddenEmployer("123")).toBeNull();
      expect(await repos.state.unhideEmployer("123")).toBe(0);
    });

    it("creates, reads, updates, deletes and restores tags", async () => {
      expect(await repos.tags.list()).toEqual([]);
      const tag = await repos.tags.create("  Работа  ", "green", now);
      expect(tag).toEqual({ id: tag.id, name: "Работа", color: "green" });
      expect(await repos.tags.get(tag.id)).toEqual(tag);
      expect(await repos.tags.knownIds()).toEqual([tag.id]);
      expect(await repos.tags.list()).toEqual([{ ...tag, count: 0 }]);
      await expect(repos.tags.create("работа", "red", now)).rejects.toBeInstanceOf(
        TagNameTakenError,
      );

      const updated = await repos.tags.update(tag.id, "Удалёнка", "blue");
      expect(updated).toEqual({ id: tag.id, name: "Удалёнка", color: "blue" });
      await expect(repos.tags.update(99999, "X", "red")).rejects.toBeInstanceOf(TagNotFoundError);
      await expect(repos.tags.delete(99999)).rejects.toBeInstanceOf(TagNotFoundError);

      const vacancy = await repos.vacancies.upsert(await prepare({ externalId: "15_1" }), now);
      const other = await repos.vacancies.upsert(await prepare({ externalId: "15_2" }), now);
      await repos.tags.setVacancyTag(vacancy.id, tag.id, true, now);
      await repos.tags.setVacancyTag(vacancy.id, tag.id, true, now);
      expect(await repos.tags.vacancyIdsFor(tag.id)).toEqual([vacancy.id]);
      expect(await repos.tags.list()).toEqual([{ ...updated, count: 1 }]);
      expect((await repos.vacancies.get(vacancy.id, now))?.tags).toEqual([updated]);

      const removed = await repos.tags.delete(tag.id);
      expect(removed).toEqual(updated);
      expect(await repos.tags.get(tag.id)).toBeNull();
      expect((await repos.vacancies.get(vacancy.id, now))?.tags).toEqual([]);

      const restored = await repos.tags.restore(
        { ...updated, vacancyIds: [vacancy.id, other.id, 99999] },
        now,
      );
      expect(restored).toEqual(updated);
      expect((await repos.tags.vacancyIdsFor(tag.id)).sort((a, b) => a - b)).toEqual(
        [vacancy.id, other.id].sort((a, b) => a - b),
      );

      await repos.tags.delete(tag.id);
      const clash = await repos.tags.create("Удалёнка", "red", now);
      await expect(
        repos.tags.restore({ ...updated, vacancyIds: [] }, now),
      ).rejects.toBeInstanceOf(TagNameTakenError);
      expect(clash.name).toBe("Удалёнка");
    });

    it("records, trims, reads back and removes action chips", async () => {
      const first = await repos.vacancies.upsert(await prepare({ externalId: "15_1" }), now);
      const second = await repos.vacancies.upsert(await prepare({ externalId: "15_2" }), now);

      await repos.actions.record(
        { action: "status", vacancyId: first.id, prev: "none", next: "favorite" },
        now,
      );
      const recent = await repos.actions.readRecent();
      expect(recent.length).toBe(1);
      expect(recent[0]).toMatchObject({
        action: "status",
        title: "Продавец",
        company: "ООО Тест",
        prevStatus: "none",
        nextStatus: "favorite",
      });

      const entry = await repos.actions.getEntry(recent[0].id);
      expect(entry).toMatchObject({
        action: "status",
        vacancyId: first.id,
        unp: null,
        batch: [],
        tag: null,
        prevStatus: "none",
        nextStatus: "favorite",
      });

      await repos.actions.record(
        { action: "status", vacancyId: first.id, prev: "favorite", next: "responded" },
        new Date("2026-12-10T12:01:00.000Z"),
      );
      const replaced = await repos.actions.readRecent();
      expect(replaced.length).toBe(1);
      expect(replaced[0].nextStatus).toBe("responded");

      await repos.actions.record(
        {
          action: "status-batch",
          status: "responded",
          entries: [
            { vacancyId: first.id, prev: "none" },
            { vacancyId: second.id, prev: "none" },
          ],
        },
        new Date("2026-12-10T12:02:00.000Z"),
      );
      const batchChip = (await repos.actions.readRecent())[0];
      const batchEntry = await repos.actions.getEntry(batchChip.id);
      expect(batchEntry?.batch).toEqual([
        [first.id, "none"],
        [second.id, "none"],
      ]);
      expect(batchEntry?.nextStatus).toBe("responded");

      await repos.actions.record(
        { action: "tag-delete", tag: { id: 7, name: "Срочно", color: "red" }, vacancyIds: [first.id] },
        new Date("2026-12-10T12:03:00.000Z"),
      );
      const tagChip = (await repos.actions.readRecent())[0];
      expect((await repos.actions.getEntry(tagChip.id))?.tag).toEqual({
        id: 7,
        name: "Срочно",
        color: "red",
        vacancyIds: [first.id],
      });

      const limited = await repos.actions.readRecent(1);
      expect(limited.length).toBe(1);
      expect(limited[0].id).toBe(tagChip.id);
      expect(await repos.actions.readRecent(0)).toEqual([]);

      await repos.actions.remove(tagChip.id);
      expect(await repos.actions.getEntry(tagChip.id)).toBeNull();
    });

    it("starts, updates, finishes and reads sync runs", async () => {
      const later = new Date("2026-12-10T12:01:00.000Z");
      const finishedAt = new Date("2026-12-10T12:02:00.000Z");
      const run = await repos.syncRuns.start(42, now);
      expect(run).toMatchObject({
        pid: 42,
        status: "running",
        startedAt: now.toISOString(),
        heartbeatAt: now.toISOString(),
        finishedAt: null,
        pagesTotal: null,
        pagesDone: 0,
      });
      expect(await repos.syncRuns.getCurrent()).toEqual(run);
      expect(await repos.syncRuns.getLast()).toEqual(run);

      await repos.syncRuns.update(run.id, { pagesTotal: 3, pagesDone: 1, found: 5 }, later);
      expect(await repos.syncRuns.getCurrent()).toMatchObject({
        pagesTotal: 3,
        pagesDone: 1,
        found: 5,
        heartbeatAt: later.toISOString(),
      });

      await repos.syncRuns.finish(run.id, "ok", { archived: 2, error: null }, finishedAt);
      expect(await repos.syncRuns.getCurrent()).toBeNull();
      expect(await repos.syncRuns.getLast()).toMatchObject({
        id: run.id,
        status: "ok",
        archived: 2,
        finishedAt: finishedAt.toISOString(),
      });
      expect((await repos.syncRuns.getLastCompleted())?.id).toBe(run.id);
    });

    it("refuses a live lock and takes over a stale one", async () => {
      const run = await repos.syncRuns.start(42, now);
      await expect(
        repos.syncRuns.start(43, new Date("2026-12-10T12:01:00.000Z")),
      ).rejects.toMatchObject({ currentRunId: run.id });
      await expect(
        repos.syncRuns.start(43, new Date("2026-12-10T12:01:00.000Z")),
      ).rejects.toBeInstanceOf(SyncLockedError);

      const staleAt = new Date("2026-12-10T12:31:00.000Z");
      const replacement = await repos.syncRuns.start(44, staleAt);
      expect(replacement.id).not.toBe(run.id);
      expect(replacement.status).toBe("running");
      const stale = await repos.actions.readRecent();
      expect(stale).toEqual([]);
      expect(await repos.syncRuns.getCurrent()).toEqual(replacement);
      expect(await repos.syncRuns.getLastCompleted()).toBeNull();
      const all = await repos.syncRuns.getLast();
      expect(all?.id).toBe(replacement.id);
    });

    it("keeps only ok and partial runs as last completed", async () => {
      const first = await repos.syncRuns.start(1, now);
      await repos.syncRuns.finish(first.id, "partial", { error: "page 2 failed" }, now);
      expect((await repos.syncRuns.getLastCompleted())?.status).toBe("partial");

      const second = await repos.syncRuns.start(2, new Date("2026-12-10T12:10:00.000Z"));
      await repos.syncRuns.finish(second.id, "failed", { error: "boom" }, now);
      expect((await repos.syncRuns.getLastCompleted())?.id).toBe(first.id);
      expect((await repos.syncRuns.getLast())?.status).toBe("failed");
    });

    it("reads OCR cache rows and finds candidates until attempts run out", async () => {
      const card = makeCard({ contacts: [phoneImage] });
      const prepared = await prepare(card);
      const { id } = await repos.vacancies.upsert(prepared, now);
      const imageHash = prepared.contacts[0].imageHash;

      expect(await repos.ocr.readCache("engine-1")).toEqual([]);
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([
        { imageHash, kind: "phone" },
      ]);

      await repos.ocr.upsertCache({
        imageHash,
        engine: "engine-1",
        kind: "phone",
        text: "read me",
        valid: true,
        createdAt: now.toISOString(),
      });
      expect(await repos.ocr.readCache("engine-1")).toEqual([
        { imageHash, kind: "phone", text: "read me" },
      ]);
      expect(await repos.ocr.readCache("engine-2")).toEqual([]);
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([]);
      expect(await repos.ocr.findCandidates("engine-2", 3)).toEqual([
        { imageHash, kind: "phone" },
      ]);

      await repos.ocr.upsertCache({
        imageHash,
        engine: "engine-1",
        kind: "phone",
        text: "",
        valid: false,
        createdAt: now.toISOString(),
      });
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([
        { imageHash, kind: "phone" },
      ]);
      await repos.ocr.upsertCache({
        imageHash,
        engine: "engine-1",
        kind: "phone",
        text: "",
        valid: false,
        createdAt: now.toISOString(),
      });
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([]);

      await repos.ocr.applyContactText(imageHash, "+375291234567", "+375 29 123-45-67", true);
      const detail = await repos.vacancies.get(id, now);
      expect(detail?.contacts[0]).toMatchObject({
        value: "+375291234567",
        valueRaw: "+375 29 123-45-67",
        valid: true,
      });
      // A valid contact with no cache row for this engine is not a candidate.
      expect(await repos.ocr.findCandidates("engine-2", 3)).toEqual([]);
      await repos.ocr.applyContactText(imageHash, null, "garbage", false);
      expect((await repos.vacancies.get(id, now))?.contacts[0]).toMatchObject({
        value: null,
        valueRaw: "garbage",
        valid: false,
      });
      expect(await repos.ocr.findCandidates("engine-2", 3)).toEqual([
        { imageHash, kind: "phone" },
      ]);
    });

    it("writes many OCR cache rows in one batch", async () => {
      const stamp = now.toISOString();
      await repos.ocr.upsertCaches([
        {
          imageHash: "hash-a",
          engine: "engine-1",
          kind: "phone",
          text: "+375291234567",
          valid: true,
          createdAt: stamp,
        },
        {
          imageHash: "hash-b",
          engine: "engine-1",
          kind: "email",
          text: "a@b.by",
          valid: true,
          createdAt: stamp,
        },
      ]);
      const cached = (await repos.ocr.readCache("engine-1")).sort((a, b) =>
        a.imageHash.localeCompare(b.imageHash),
      );
      expect(cached).toEqual([
        { imageHash: "hash-a", kind: "phone", text: "+375291234567" },
        { imageHash: "hash-b", kind: "email", text: "a@b.by" },
      ]);

      await repos.ocr.upsertCaches([
        {
          imageHash: "hash-a",
          engine: "engine-1",
          kind: "phone",
          text: "bad",
          valid: false,
          createdAt: stamp,
        },
      ]);
      const updated = await repos.ocr.readCache("engine-1");
      expect(updated.find((row) => row.imageHash === "hash-a")).toEqual({
        imageHash: "hash-a",
        kind: "phone",
        text: "bad",
      });

      await repos.ocr.upsertCaches([]);
    });

    it("applies many recognised contact texts in one batch", async () => {
      const cardA = makeCard({
        externalId: "15_1",
        contacts: [phoneImage, secondPhoneImage],
      });
      const cardB = makeCard({ externalId: "15_2", contacts: [phoneImage, emailLink] });
      const preparedA = await prepare(cardA);
      const preparedB = await prepare(cardB);
      await repos.vacancies.upsertMany([preparedA, preparedB], now);
      const phoneHash = preparedA.contacts[0].imageHash;
      const secondHash = preparedA.contacts[1].imageHash;

      await repos.ocr.applyContactTexts([
        {
          imageHash: phoneHash,
          value: "+375291234567",
          valueRaw: "+375 29 123-45-67",
          valid: true,
        },
        {
          imageHash: secondHash,
          value: "+375333456789",
          valueRaw: "+375 33 345-67-89",
          valid: true,
        },
        {
          imageHash: secondHash,
          value: null,
          valueRaw: "garbage",
          valid: false,
        },
      ]);

      const listed = await repos.vacancies.list("all", now);
      for (const summary of listed) {
        const detail = await repos.vacancies.get(summary.id, now);
        const phone = detail?.contacts.find((row) => row.imageHash === phoneHash);
        expect(phone).toMatchObject({
          value: "+375291234567",
          valueRaw: "+375 29 123-45-67",
          valid: true,
        });
        const second = detail?.contacts.find((row) => row.imageHash === secondHash);
        if (second !== undefined) {
          expect(second).toMatchObject({ value: null, valueRaw: "garbage", valid: false });
        }
      }
      expect(await repos.ocr.applyContactTexts([])).toBeUndefined();
    });

    it("keeps an image a candidate while any of its contacts lacks a valid value", async () => {
      const imageHash = (await prepare(makeCard({ contacts: [phoneImage] }))).contacts[0].imageHash;
      await repos.vacancies.upsert(await prepare(makeCard({ contacts: [phoneImage] })), now);

      await repos.ocr.applyContactText(imageHash, "+375291234567", "+375 29 123-45-67", true);
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([]);

      // A second vacancy with the same picture starts with no remembered value.
      await repos.vacancies.upsert(
        await prepare(makeCard({ externalId: "15_2", contacts: [phoneImage] })),
        now,
      );
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([{ imageHash, kind: "phone" }]);

      await repos.ocr.applyContactText(imageHash, "+375291234567", "+375 29 123-45-67", true);
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([]);

      // valid = 1 with an empty value is not a recognised contact.
      await repos.ocr.applyContactText(imageHash, "", "", true);
      expect(await repos.ocr.findCandidates("engine-1", 3)).toEqual([{ imageHash, kind: "phone" }]);
    });

    it("commits and rolls back transactions", async () => {
      await repos.transaction(async (tx) => {
        await tx.settings.set("a", "1", now);
        await tx.settings.set("b", "2", now);
      });
      expect(await repos.settings.get("a")).toBe("1");
      expect(await repos.settings.get("b")).toBe("2");

      await expect(
        repos.transaction(async (tx) => {
          await tx.settings.set("a", "changed", now);
          await tx.tags.create("X", "red", now);
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      expect(await repos.settings.get("a")).toBe("1");
      expect(await repos.tags.list()).toEqual([]);
      expect(await repos.settings.get("b")).toBe("2");

      await repos.settings.set("c", "3", now);
      expect(await repos.settings.get("c")).toBe("3");
    });

    it("queues calls while a transaction is open", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const order: string[] = [];

      const first = repos.transaction(async (tx) => {
        await tx.settings.set("k", "first", now);
        order.push("first-write");
        await gate;
        order.push("first-end");
      });
      const read = repos.settings.get("k").then((value) => {
        order.push("read");
        return value;
      });
      const second = repos.transaction(async (tx) => {
        order.push("second-start");
        await tx.settings.set("k", "second", now);
      });

      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(order).toEqual(["first-write"]);
      release();
      await first;
      expect(await read).toBe("first");
      await second;
      expect(order).toEqual(["first-write", "first-end", "read", "second-start"]);
      expect(await repos.settings.get("k")).toBe("second");
    });

    it("rejects a nested transaction and keeps working afterwards", async () => {
      await expect(
        repos.transaction(async (tx) => tx.transaction(async () => "inner")),
      ).rejects.toThrow(/nested/i);
      await repos.settings.set("after", "ok", now);
      expect(await repos.settings.get("after")).toBe("ok");
    });

    it("refuses outer repositories called inside transaction work instead of deadlocking", async () => {
      await repos.transaction(async (tx) => {
        const outcome = await Promise.race([
          repos.settings.get("x").then(
            () => "resolved",
            (error: unknown) => error,
          ),
          new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 50)),
        ]);
        expect(outcome).toBeInstanceOf(Error);
        expect((outcome as Error).message).toMatch(/tx repositories/);
        await tx.settings.set("after", "ok", now);
      });
      expect(await repos.settings.get("after")).toBe("ok");
    });
  });
}
