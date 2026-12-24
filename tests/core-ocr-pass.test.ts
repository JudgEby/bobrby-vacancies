import { describe, expect, it } from "vitest";

import type { ContactKind } from "../core/domain/ocr-validate";
import type { OcrEngine } from "../core/ports/ocr";
import type {
  ActionLogRepository,
  OcrCacheWrite,
  OcrRepository,
  Repositories,
  SettingsRepository,
  StateRepository,
  SyncRunRepository,
  TagRepository,
  VacancyRepository,
} from "../core/ports/repositories";
import { runOcrPass } from "../core/use-cases/ocr-pass";

interface FakeContact {
  imageHash: string;
  kind: ContactKind;
  value: string | null;
  valueRaw: string | null;
  valid: boolean;
}

interface FakeCacheRow {
  imageHash: string;
  engine: string;
  kind: ContactKind;
  text: string;
  valid: boolean;
  attempts: number;
  createdAt: string;
}

interface FakeState {
  contacts: FakeContact[];
  cache: FakeCacheRow[];
}

function makeFakeRepositories(state: FakeState): Repositories {
  const unused = new Proxy(
    {},
    {
      get() {
        throw new Error("repository area not used by the OCR pass");
      },
    },
  );

  const ocr: OcrRepository = {
    async readCache(engineVersion) {
      return state.cache
        .filter((row) => row.engine === engineVersion)
        .map((row) => ({ imageHash: row.imageHash, kind: row.kind, text: row.text }));
    },
    async findCandidates(engineVersion, maxAttempts) {
      const seen = new Set<string>();
      const candidates: Array<{ imageHash: string; kind: ContactKind }> = [];
      for (const contact of state.contacts) {
        const key = `${contact.kind}\u0000${contact.imageHash}`;
        if (seen.has(key)) continue;
        // Mirrors the real candidate rule: an image whose contacts all carry a
        // valid value is never offered to the engine, cache or no cache.
        const lacksValue = state.contacts.some(
          (row) =>
            row.imageHash === contact.imageHash &&
            (row.value === null || row.value === "" || !row.valid),
        );
        if (!lacksValue) continue;
        const cache = state.cache.find(
          (row) => row.imageHash === contact.imageHash && row.engine === engineVersion,
        );
        if (
          cache !== undefined &&
          (cache.valid || cache.attempts >= maxAttempts)
        ) {
          continue;
        }
        seen.add(key);
        candidates.push({ imageHash: contact.imageHash, kind: contact.kind });
      }
      return candidates.sort((a, b) => a.imageHash.localeCompare(b.imageHash));
    },
    async upsertCache(entry: OcrCacheWrite) {
      const existing = state.cache.find(
        (row) => row.imageHash === entry.imageHash && row.engine === entry.engine,
      );
      if (existing === undefined) {
        state.cache.push({
          imageHash: entry.imageHash,
          engine: entry.engine,
          kind: entry.kind,
          text: entry.text,
          valid: entry.valid,
          attempts: 1,
          createdAt: entry.createdAt,
        });
      } else {
        existing.kind = entry.kind;
        existing.text = entry.text;
        existing.valid = entry.valid;
        existing.attempts += 1;
        existing.createdAt = entry.createdAt;
      }
    },
    async upsertCaches(entries) {
      for (const entry of entries) await ocr.upsertCache(entry);
    },
    async applyContactText(imageHash, value, valueRaw, valid) {
      for (const contact of state.contacts) {
        if (contact.imageHash !== imageHash) continue;
        if (
          contact.value === value &&
          contact.valueRaw === valueRaw &&
          contact.valid === valid
        ) {
          continue;
        }
        contact.value = value;
        contact.valueRaw = valueRaw;
        contact.valid = valid;
      }
    },
    async applyContactTexts(updates) {
      for (const update of updates) {
        await ocr.applyContactText(
          update.imageHash,
          update.value,
          update.valueRaw,
          update.valid,
        );
      }
    },
  };

  const repositories: Repositories = {
    vacancies: unused as VacancyRepository,
    state: unused as StateRepository,
    tags: unused as TagRepository,
    settings: unused as SettingsRepository,
    actions: unused as ActionLogRepository,
    syncRuns: unused as SyncRunRepository,
    ocr,
    deviceSync: unused as import("../core/ports/device-sync").DeviceSyncRepository,
    async transaction<T>(work: (tx: Repositories) => Promise<T>): Promise<T> {
      return work(repositories);
    },
  };
  return repositories;
}

function contact(imageHash: string, kind: ContactKind = "phone"): FakeContact {
  return { imageHash, kind, value: null, valueRaw: null, valid: false };
}

function imagesMap(hashes: string[]): Map<string, Uint8Array> {
  return new Map(hashes.map((hash) => [hash, new Uint8Array([1, 2, 3])]));
}

function engineReturning(text: string): OcrEngine & { calls: number } {
  return {
    calls: 0,
    async recognise() {
      this.calls += 1;
      return text;
    },
    async close() {},
  };
}

describe("core OCR pass", () => {
  it("recognises an uncached image and writes valid contact text and cache", async () => {
    const state: FakeState = { contacts: [contact("h1")], cache: [] };
    const engine = engineReturning("+375 29 123-45-67");

    const result = await runOcrPass(makeFakeRepositories(state), {
      images: imagesMap(["h1"]),
      engine,
      engineVersion: "engine-1",
      now: () => new Date("2026-12-10T12:00:00.000Z"),
    });

    expect(result).toEqual({ done: 1, total: 1, failed: 0, error: null });
    expect(engine.calls).toBe(1);
    expect(state.contacts[0]).toMatchObject({
      value: "+375291234567",
      valueRaw: "+375 29 123-45-67",
      valid: true,
    });
    expect(state.cache).toEqual([
      {
        imageHash: "h1",
        engine: "engine-1",
        kind: "phone",
        text: "+375 29 123-45-67",
        valid: true,
        attempts: 1,
        createdAt: "2026-12-10T12:00:00.000Z",
      },
    ]);
  });

  it("fills a new contact from the cache without calling the engine", async () => {
    const state: FakeState = {
      contacts: [contact("h1")],
      cache: [
        {
          imageHash: "h1",
          engine: "engine-1",
          kind: "phone",
          text: "+375291234567",
          valid: true,
          attempts: 1,
          createdAt: "2026-12-10T12:00:00.000Z",
        },
      ],
    };
    state.contacts.push(contact("h1"));

    const engine: OcrEngine = {
      async recognise() {
        throw new Error("engine must not be called for a cached image");
      },
      async close() {},
    };
    const result = await runOcrPass(makeFakeRepositories(state), {
      images: imagesMap(["h1"]),
      engine,
      engineVersion: "engine-1",
    });

    expect(result).toEqual({ done: 0, total: 0, failed: 0, error: null });
    expect(state.contacts.every((row) => row.value === "+375291234567" && row.valid)).toBe(true);
  });

  it("retries an invalid recognition until the third attempt, then stops", async () => {
    const state: FakeState = { contacts: [contact("h1")], cache: [] };
    const engine = engineReturning("not a phone");
    const repos = makeFakeRepositories(state);

    for (let pass = 1; pass <= 4; pass += 1) {
      const result = await runOcrPass(repos, {
        images: imagesMap(["h1"]),
        engine,
        engineVersion: "engine-1",
      });
      if (pass <= 3) {
        expect(result).toMatchObject({ done: 1, total: 1, failed: 0 });
      } else {
        expect(result).toMatchObject({ done: 0, total: 0, failed: 0 });
      }
    }

    expect(engine.calls).toBe(3);
    expect(state.cache[0]).toMatchObject({ text: "not a phone", valid: false, attempts: 3 });
    expect(state.contacts[0]).toMatchObject({ value: null, valueRaw: "not a phone", valid: false });
  });

  it("counts a failed OCR write as an image failure without throwing", async () => {
    const state: FakeState = { contacts: [contact("h1")], cache: [] };
    const repos = makeFakeRepositories(state);
    let failures = 1;
    const original = repos.ocr.upsertCaches;
    repos.ocr.upsertCaches = async (entries) => {
      if (failures > 0) {
        failures -= 1;
        throw new Error("disk I/O error");
      }
      await original(entries);
    };

    const result = await runOcrPass(repos, {
      images: imagesMap(["h1"]),
      engine: engineReturning("+375 29 123-45-67"),
      engineVersion: "engine-1",
    });

    expect(result).toEqual({ done: 0, total: 1, failed: 1, error: "disk I/O error" });
    expect(state.cache[0]).toMatchObject({ text: "", valid: false, attempts: 1 });
    expect(state.contacts[0]).toMatchObject({ value: null, valid: false });
  });

  it("records a throwing engine as a failed attempt without rejecting", async () => {
    const state: FakeState = { contacts: [contact("h1")], cache: [] };
    const engine: OcrEngine = {
      async recognise() {
        throw new Error("boom");
      },
      async close() {},
    };

    const result = await runOcrPass(makeFakeRepositories(state), {
      images: imagesMap(["h1"]),
      engine,
      engineVersion: "engine-1",
    });

    expect(result).toEqual({ done: 0, total: 1, failed: 1, error: "boom" });
    expect(state.cache[0]).toMatchObject({ text: "", valid: false, attempts: 1 });
    expect(state.contacts[0]).toMatchObject({ value: null, valueRaw: null, valid: false });
  });

  it("aborts after three consecutive failures with no success", async () => {
    const hashes = ["h1", "h2", "h3", "h4", "h5"];
    const state: FakeState = { contacts: hashes.map((hash) => contact(hash)), cache: [] };
    let calls = 0;
    const engine: OcrEngine = {
      async recognise() {
        calls += 1;
        throw new Error("engine broken");
      },
      async close() {},
    };

    const result = await runOcrPass(makeFakeRepositories(state), {
      images: imagesMap(hashes),
      engine,
      engineVersion: "engine-1",
      concurrency: 1,
    });

    expect(calls).toBe(3);
    expect(result).toEqual({ done: 0, total: 5, failed: 3, error: "engine broken" });
    expect(state.cache.length).toBe(3);
  });

  it("counts a timed-out recognition as failed and writes a failure cache row", async () => {
    const state: FakeState = { contacts: [contact("h1")], cache: [] };
    const engine: OcrEngine = {
      async recognise() {
        return new Promise<string>(() => {});
      },
      async close() {},
    };

    const result = await runOcrPass(makeFakeRepositories(state), {
      images: imagesMap(["h1"]),
      engine,
      engineVersion: "engine-1",
      recogniseTimeoutMs: 15,
    });

    expect(result.done).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.error).toMatch(/longer than 15 ms/);
    expect(state.cache[0]).toMatchObject({ text: "", valid: false, attempts: 1 });
  });

  it("awaits async progress reporting before the pass resolves", async () => {
    const hashes = ["h1", "h2", "h3"];
    const state: FakeState = { contacts: hashes.map((hash) => contact(hash)), cache: [] };
    const engine = engineReturning("+375291234567");
    const seen: Array<[number, number]> = [];

    await runOcrPass(makeFakeRepositories(state), {
      images: imagesMap(hashes),
      engine,
      engineVersion: "engine-1",
      concurrency: 1,
      onProgress: async (done, total) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        seen.push([done, total]);
      },
    });

    expect(seen).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("closes only the engine it created", async () => {
    let createdClosed = 0;
    let injectedClosed = 0;
    const created: OcrEngine = {
      async recognise() {
        return "+375291234567";
      },
      async close() {
        createdClosed += 1;
      },
    };
    const injected: OcrEngine = {
      async recognise() {
        return "+375291234567";
      },
      async close() {
        injectedClosed += 1;
      },
    };

    const withFactory = await runOcrPass(
      makeFakeRepositories({ contacts: [contact("h1")], cache: [] }),
      {
        images: imagesMap(["h1"]),
        createEngine: () => created,
        engineVersion: "engine-1",
      },
    );
    expect(withFactory.done).toBe(1);
    expect(createdClosed).toBe(1);

    await runOcrPass(makeFakeRepositories({ contacts: [contact("h1")], cache: [] }), {
      images: imagesMap(["h1"]),
      engine: injected,
      engineVersion: "engine-1",
    });
    expect(injectedClosed).toBe(0);
  });
});
