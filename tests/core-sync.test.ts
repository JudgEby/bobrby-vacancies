import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { prepareVacancy, type PreparedVacancy } from "../core/domain/cards";
import type { ContactKind } from "../core/domain/ocr-validate";
import { STALE_LOCK_MINUTES, SyncLockedError, type SyncRun, type SyncRunPatch } from "../core/domain/sync";
import type { HashPort } from "../core/ports/hash";
import type { HttpPort } from "../core/ports/http";
import type { OcrEngine } from "../core/ports/ocr";
import type {
  ActionLogRepository,
  OcrCacheWrite,
  Repositories,
  SettingsRepository,
  StateRepository,
  TagRepository,
  VacancyRepository,
} from "../core/ports/repositories";
import { runSync, type RunSyncDeps } from "../core/use-cases/sync";
import { makeCard } from "./helpers/card";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const BASE_URL = "https://fixtures.test/job/vacancy/";
const noDelay = async (): Promise<void> => {};

const hash: HashPort = {
  async sha256Hex(input) {
    return createHash("sha256")
      .update(typeof input === "string" ? input : Buffer.from(input))
      .digest("hex");
  },
};

const PAGE_1 = readFileSync(fileURLToPath(new URL("./fixtures/page-1.html", import.meta.url)), "utf8");
const PAGE_N = readFileSync(fileURLToPath(new URL("./fixtures/page-2.html", import.meta.url)), "utf8");

interface HttpOptions {
  totalCount?: number;
  failures?: Record<number, number>;
  overrides?: Record<number, string>;
}

function bodyOf(page: number, options: HttpOptions): string {
  const override = options.overrides?.[page];
  if (override !== undefined) return override;
  if (page === 1) {
    return options.totalCount === undefined
      ? PAGE_1
      : PAGE_1.replace(/(page_listing_counter">)\d+/, `$1${options.totalCount}`);
  }
  return PAGE_N.replace(
    /rec_id="15_(\d+)"/g,
    (_match, id: string) => `rec_id="15_${page}${id}"`,
  );
}

function pageOf(url: string): number {
  return Number.parseInt(new URL(url).searchParams.get("page") ?? "1", 10);
}

function createFakeHttp(options: HttpOptions = {}): { http: HttpPort; requests: string[] } {
  const requests: string[] = [];
  const remaining: Record<number, number> = { ...options.failures };
  const http: HttpPort = {
    async getText(url) {
      requests.push(url);
      const page = pageOf(url);
      const left = remaining[page] ?? 0;
      if (left > 0) {
        remaining[page] = left - 1;
        throw new Error(`HTTP 500 for ${url}`);
      }
      return bodyOf(page, options);
    },
  };
  return { http, requests };
}

interface StoredVacancy {
  id: number;
  prepared: PreparedVacancy;
  lastSeenAt: string;
  removedAt: string | null;
}

interface StoredContact {
  vacancyId: number;
  kind: ContactKind;
  imageHash: string;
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
  vacancies: Map<string, StoredVacancy>;
  contacts: StoredContact[];
  runs: SyncRun[];
  cache: FakeCacheRow[];
  nextVacancyId: number;
  nextRunId: number;
}

function createFakeRepos(options: { failUpsertAfter?: number } = {}): {
  repos: Repositories;
  state: FakeState;
} {
  const state: FakeState = {
    vacancies: new Map(),
    contacts: [],
    runs: [],
    cache: [],
    nextVacancyId: 1,
    nextRunId: 1,
  };
  let upsertCalls = 0;

  const unused = new Proxy(
    {},
    {
      get() {
        throw new Error("repository area not used by the crawl");
      },
    },
  );

  function newestFirst(runs: SyncRun[]): SyncRun[] {
    return [...runs].sort((a, b) => {
      if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? 1 : -1;
      return b.id - a.id;
    });
  }

  const vacancies = {
    async upsert(prepared: PreparedVacancy, now: Date) {
      upsertCalls += 1;
      if (options.failUpsertAfter !== undefined && upsertCalls > options.failUpsertAfter) {
        throw new Error("disk I/O error");
      }
      const existing = state.vacancies.get(prepared.externalId);
      if (existing !== undefined) {
        const previous = new Map(
          state.contacts
            .filter((contact) => contact.vacancyId === existing.id)
            .map((contact) => [`${contact.kind}\u0000${contact.imageHash}`, contact]),
        );
        state.contacts = state.contacts.filter(
          (contact) => contact.vacancyId !== existing.id,
        );
        for (const contact of prepared.contacts) {
          const remembered = previous.get(`${contact.kind}\u0000${contact.imageHash}`);
          state.contacts.push({
            vacancyId: existing.id,
            kind: contact.kind,
            imageHash: contact.imageHash,
            value: remembered?.value ?? null,
            valueRaw: remembered?.valueRaw ?? null,
            valid: remembered?.valid ?? false,
          });
        }
        const contentUpdated = existing.prepared.contentHash !== prepared.contentHash;
        existing.prepared = prepared;
        existing.lastSeenAt = now.toISOString();
        existing.removedAt = null;
        return { id: existing.id, inserted: false, contentUpdated };
      }
      const id = state.nextVacancyId;
      state.nextVacancyId += 1;
      state.vacancies.set(prepared.externalId, {
        id,
        prepared,
        lastSeenAt: now.toISOString(),
        removedAt: null,
      });
      for (const contact of prepared.contacts) {
        state.contacts.push({
          vacancyId: id,
          kind: contact.kind,
          imageHash: contact.imageHash,
          value: null,
          valueRaw: null,
          valid: false,
        });
      }
      return { id, inserted: true, contentUpdated: false };
    },
    async upsertMany(prepared: PreparedVacancy[], now: Date) {
      let inserted = 0;
      let updated = 0;
      for (const item of prepared) {
        const result = await vacancies.upsert(item, now);
        if (result.inserted) inserted += 1;
        else updated += 1;
      }
      return { inserted, updated };
    },
    async archiveMissing(runStartedAt: Date, now: Date) {
      let archived = 0;
      const cutoff = runStartedAt.toISOString();
      for (const vacancy of state.vacancies.values()) {
        if (vacancy.removedAt === null && vacancy.lastSeenAt < cutoff) {
          vacancy.removedAt = now.toISOString();
          archived += 1;
        }
      }
      return archived;
    },
  } as unknown as VacancyRepository;

  const syncRuns = {
    async start(pid: number | null, now: Date): Promise<SyncRun> {
      const current = newestFirst(state.runs.filter((run) => run.status === "running"))[0];
      if (current !== undefined) {
        const silentMinutes = (now.getTime() - Date.parse(current.heartbeatAt)) / 60000;
        if (silentMinutes < STALE_LOCK_MINUTES) throw new SyncLockedError(current.id);
        current.status = "failed";
        current.finishedAt = now.toISOString();
        current.error =
          `stale lock taken over (no progress for ${Math.round(silentMinutes)} minutes, ` +
          `pid ${current.pid ?? "unknown"})`;
      }
      const run: SyncRun = {
        id: state.nextRunId,
        pid,
        startedAt: now.toISOString(),
        heartbeatAt: now.toISOString(),
        finishedAt: null,
        status: "running",
        pagesTotal: null,
        pagesDone: 0,
        found: 0,
        inserted: 0,
        updated: 0,
        archived: 0,
        ocrDone: 0,
        ocrTotal: 0,
        error: null,
      };
      state.nextRunId += 1;
      state.runs.push(run);
      return { ...run };
    },
    async update(id: number, patch: SyncRunPatch, now: Date) {
      const run = state.runs.find((item) => item.id === id);
      if (run === undefined) return;
      Object.assign(run, patch);
      run.heartbeatAt = now.toISOString();
    },
    async finish(
      id: number,
      status: Exclude<SyncRun["status"], "running">,
      patch: SyncRunPatch | undefined,
      now: Date,
    ) {
      const run = state.runs.find((item) => item.id === id);
      if (run === undefined) return;
      if (patch !== undefined) {
        Object.assign(run, patch);
        run.heartbeatAt = now.toISOString();
      }
      run.status = status;
      run.finishedAt = now.toISOString();
    },
    async getCurrent() {
      const run = newestFirst(state.runs.filter((item) => item.status === "running"))[0];
      return run ?? null;
    },
    async getLast() {
      return newestFirst(state.runs)[0] ?? null;
    },
    async getLastCompleted() {
      return (
        newestFirst(state.runs.filter((run) => run.status === "ok" || run.status === "partial"))[0] ??
        null
      );
    },
  };

  const ocr = {
    async readCache(engineVersion: string) {
      return state.cache
        .filter((row) => row.engine === engineVersion)
        .map((row) => ({ imageHash: row.imageHash, kind: row.kind, text: row.text }));
    },
    async findCandidates(engineVersion: string, maxAttempts: number) {
      const seen = new Set<string>();
      const candidates: Array<{ imageHash: string; kind: ContactKind }> = [];
      for (const contact of state.contacts) {
        const key = `${contact.kind}\u0000${contact.imageHash}`;
        if (seen.has(key)) continue;
        const cache = state.cache.find(
          (row) => row.imageHash === contact.imageHash && row.engine === engineVersion,
        );
        if (cache !== undefined && (cache.valid || cache.attempts >= maxAttempts)) continue;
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
    async upsertCaches(
      entries: Array<{
        imageHash: string;
        engine: string;
        kind: ContactKind;
        text: string;
        valid: boolean;
        createdAt: string;
      }>,
    ) {
      for (const entry of entries) await ocr.upsertCache(entry);
    },
    async applyContactText(
      imageHash: string,
      value: string | null,
      valueRaw: string,
      valid: boolean,
    ) {
      for (const contact of state.contacts) {
        if (contact.imageHash !== imageHash) continue;
        contact.value = value;
        contact.valueRaw = valueRaw;
        contact.valid = valid;
      }
    },
    async applyContactTexts(
      updates: Array<{
        imageHash: string;
        value: string | null;
        valueRaw: string;
        valid: boolean;
      }>,
    ) {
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
    vacancies,
    state: unused as StateRepository,
    tags: unused as TagRepository,
    settings: unused as SettingsRepository,
    actions: unused as ActionLogRepository,
    syncRuns,
    ocr,
    deviceSync: unused as import("../core/ports/device-sync").DeviceSyncRepository,
    async transaction<T>(work: (tx: Repositories) => Promise<T>): Promise<T> {
      const snapshot = {
        vacancies: new Map(
          [...state.vacancies].map(([key, value]) => [key, { ...value }]),
        ),
        contacts: state.contacts.map((contact) => ({ ...contact })),
        cache: state.cache.map((row) => ({ ...row })),
      };
      try {
        return await work(repositories);
      } catch (error) {
        state.vacancies = snapshot.vacancies;
        state.contacts = snapshot.contacts;
        state.cache = snapshot.cache;
        throw error;
      }
    },
  };
  return { repos: repositories, state };
}

function run(
  repos: Repositories,
  http: HttpPort,
  extra: Partial<RunSyncDeps> = {},
): ReturnType<typeof runSync> {
  return runSync(repos, {
    http,
    hash,
    baseUrl: BASE_URL,
    sleep: noDelay,
    skipOcr: true,
    now: () => NOW,
    pid: 42,
    ...extra,
  });
}

function fakeEngine(): OcrEngine & { calls: number } {
  const engine = {
    calls: 0,
    async recognise(_bytes: Uint8Array, kind: ContactKind): Promise<string> {
      engine.calls += 1;
      return kind === "phone" ? "+375 29 6319585" : "jobs@example.by";
    },
    async close(): Promise<void> {},
  };
  return engine;
}

describe("core runSync: a complete pass", () => {
  it("crawls every page and stores each vacancy once", async () => {
    const { http, requests } = createFakeHttp();
    const { repos, state } = createFakeRepos();

    const result = await run(repos, http);

    expect(result.status).toBe("ok");
    expect(result.error).toBeNull();
    expect(result.pagesTotal).toBe(19);
    expect(result.pagesDone).toBe(19);
    expect(result.found).toBe(949);
    expect(result.inserted).toBe(949);
    expect(result.updated).toBe(0);
    expect(result.archived).toBe(0);
    expect(state.vacancies.size).toBe(949);
    expect(requests).toHaveLength(19);
    expect((await repos.syncRuns.getLast())?.status).toBe("ok");
  });

  it("updates instead of duplicating on a second run", async () => {
    const first = createFakeHttp();
    const { repos, state } = createFakeRepos();
    await run(repos, first.http);

    const second = await run(repos, createFakeHttp().http);

    expect(second.status).toBe("ok");
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(949);
    expect(state.vacancies.size).toBe(949);
  });
});

describe("core runSync: a lost page", () => {
  it("finishes partial, archives nothing and stops retrying after four attempts", async () => {
    const { http, requests } = createFakeHttp({ failures: { 7: Infinity } });
    const { repos, state } = createFakeRepos();
    await repos.vacancies.upsert(
      await prepareVacancy(makeCard({ externalId: "15_999999" }), (input) => hash.sha256Hex(input)),
      new Date(NOW.getTime() - 3 * 24 * 60 * 60 * 1000),
    );

    const result = await run(repos, http);

    expect(result.status).toBe("partial");
    expect(result.pagesDone).toBe(18);
    expect(result.found).toBe(899);
    expect(result.error).toContain("page 7");
    expect(result.archived).toBe(0);
    expect(state.vacancies.size).toBe(900);
    expect(state.vacancies.get("15_999999")?.removedAt).toBeNull();
    expect(requests.filter((url) => pageOf(url) === 7)).toHaveLength(4);
    expect((await repos.syncRuns.getLast())?.status).toBe("partial");
  });
});

describe("core runSync: retries and coverage", () => {
  it("retries a failing page with the configured delays and still finishes ok", async () => {
    const { http, requests } = createFakeHttp({ failures: { 3: 2 } });
    const { repos } = createFakeRepos();
    const delays: number[] = [];

    const result = await run(repos, http, {
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    expect(result.status).toBe("ok");
    expect(result.found).toBe(949);
    expect(requests.filter((url) => pageOf(url) === 3)).toHaveLength(3);
    expect(delays).toContain(2000);
    expect(delays).toContain(5000);
    expect(delays).toContain(1200);
  });

  it("gives up on a page after the third retry", async () => {
    const { http, requests } = createFakeHttp({ failures: { 3: Infinity } });
    const { repos } = createFakeRepos();

    await run(repos, http);

    expect(requests.filter((url) => pageOf(url) === 3)).toHaveLength(4);
  });

  it("refuses to archive when the crawl covered less than 90% of the counter", async () => {
    const { http } = createFakeHttp({ totalCount: 5000 });
    const { repos, state } = createFakeRepos();

    const result = await run(repos, http);

    expect(result.status).toBe("partial");
    expect(result.error).toContain("90%");
    expect(result.archived).toBe(0);
    expect(state.vacancies.size).toBe(949);
  });
});

describe("core runSync: broken markup", () => {
  it("fails without touching vacancies when a page is not a listing", async () => {
    const { http } = createFakeHttp({ overrides: { 5: "<html><body>captcha</body></html>" } });
    const { repos, state } = createFakeRepos();

    const result = await run(repos, http);

    expect(result.status).toBe("failed");
    expect(result.error).toContain("page 5");
    expect(state.vacancies.size).toBe(0);
    expect((await repos.syncRuns.getLast())?.status).toBe("failed");
  });

  it("fails when page 1 never answers", async () => {
    const { http } = createFakeHttp({ failures: { 1: Infinity } });
    const { repos, state } = createFakeRepos();

    const result = await run(repos, http);

    expect(result.status).toBe("failed");
    expect(result.error).toContain("page 1");
    expect(result.pagesTotal).toBeNull();
    expect(state.vacancies.size).toBe(0);
  });
});

describe("core runSync: the lock and the archive", () => {
  it("refuses to crawl while another run holds the lock", async () => {
    const { http, requests } = createFakeHttp();
    const { repos, state } = createFakeRepos();
    const active = await repos.syncRuns.start(42, NOW);

    const result = await run(repos, http, { now: () => new Date(NOW.getTime() + 60_000) });

    expect(result.status).toBe("locked");
    expect(result.runId).toBe(active.id);
    expect(result.error).toContain("in progress");
    expect(requests).toHaveLength(0);
    expect(state.runs).toHaveLength(1);
  });

  it("archives a vacancy the site no longer lists on a complete pass", async () => {
    const { http } = createFakeHttp();
    const { repos, state } = createFakeRepos();
    await repos.vacancies.upsert(
      await prepareVacancy(makeCard({ externalId: "15_999999" }), (input) => hash.sha256Hex(input)),
      new Date(NOW.getTime() - 3 * 24 * 60 * 60 * 1000),
    );

    const result = await run(repos, http);

    expect(result.status).toBe("ok");
    expect(result.archived).toBe(1);
    expect(state.vacancies.get("15_999999")?.removedAt).toBe(NOW.toISOString());
  });

  it("closes the run failed and keeps no cards when a write breaks", async () => {
    const { http } = createFakeHttp();
    const { repos, state } = createFakeRepos({ failUpsertAfter: 5 });

    const result = await run(repos, http);

    expect(result.status).toBe("failed");
    expect(result.error).toContain("could not write the crawl");
    expect(result.error).toContain("disk I/O error");
    expect(state.vacancies.size).toBe(0);
    expect(state.contacts).toHaveLength(0);
    expect((await repos.syncRuns.getLast())?.status).toBe("failed");
    expect(await repos.syncRuns.getCurrent()).toBeNull();
  });
});

describe("core runSync: contact recognition", () => {
  it("runs the OCR pass as part of the crawl and reports counters on the run", async () => {
    const { http } = createFakeHttp();
    const { repos, state } = createFakeRepos();
    const engine = fakeEngine();

    const result = await run(repos, http, {
      skipOcr: false,
      ocr: { engine, engineVersion: "engine-1" },
    });

    expect(result.status).toBe("ok");
    expect(result.ocrTotal).toBeGreaterThan(100);
    expect(result.ocrDone).toBe(result.ocrTotal);
    expect(engine.calls).toBe(result.ocrTotal);
    const runRow = await repos.syncRuns.getLast();
    expect(runRow?.ocrDone).toBe(result.ocrDone);
    expect(runRow?.ocrTotal).toBe(result.ocrTotal);
    const filled = state.contacts.filter((contact) => contact.value !== null);
    expect(filled.length).toBeGreaterThan(result.ocrTotal);
    expect(filled.every((contact) => contact.valid)).toBe(true);
  });

  it("skips the pass when asked and keeps the crawled cards", async () => {
    const { http } = createFakeHttp();
    const { repos, state } = createFakeRepos();
    const engine = fakeEngine();

    const result = await run(repos, http, {
      skipOcr: true,
      ocr: { engine, engineVersion: "engine-1" },
    });

    expect(result.status).toBe("ok");
    expect(result.ocrDone).toBe(0);
    expect(result.ocrTotal).toBe(0);
    expect(engine.calls).toBe(0);
    expect(state.vacancies.size).toBe(949);
    expect(state.contacts.some((contact) => contact.value !== null)).toBe(false);
  });

  it("keeps the run ok when the engine cannot start", async () => {
    const { http } = createFakeHttp();
    const { repos } = createFakeRepos();
    const broken: OcrEngine = {
      async recognise(): Promise<string> {
        throw new Error("model is missing");
      },
      async close(): Promise<void> {},
    };

    const result = await run(repos, http, {
      skipOcr: false,
      ocr: { engine: broken, engineVersion: "engine-1" },
    });

    expect(result.status).toBe("ok");
    expect(result.found).toBe(949);
    expect(result.error).toContain("ocr");
    expect(result.error).toContain("model is missing");
    expect((await repos.syncRuns.getLast())?.status).toBe("ok");
  });
});
