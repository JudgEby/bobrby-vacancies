import { prepareVacancy, type PreparedVacancy } from "../domain/cards";
import { parseListingPage } from "../domain/parser";
import { SyncLockedError, type SyncRun } from "../domain/sync";
import type { VacancyCard } from "../domain/types";
import type { HashPort } from "../ports/hash";
import type { HttpPort } from "../ports/http";
import type { OcrEngine } from "../ports/ocr";
import type { Repositories } from "../ports/repositories";
import { runOcrPass } from "./ocr-pass";

/** The section the crawl reads; every page lives under it. */
export const DEFAULT_BASE_URL = "https://bobr.by/job/vacancy/";

/** Politeness: one request at a time, this far apart. */
export const PAGE_DELAY_MS = 1200;

/** Attempts after the first, and how long to wait before each. */
export const RETRY_DELAYS_MS = [2000, 5000, 10000];

/** A complete pass must collect this share of the counter on page 1. */
export const MIN_COVERAGE_RATIO = 0.9;

/** A single page must answer within this time, or it counts as a failure. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** What one crawl ended as, mirroring its `sync_runs` row. */
export interface SyncResult {
  status: "ok" | "partial" | "failed" | "locked";
  runId: number | null;
  pagesTotal: number | null;
  pagesDone: number;
  found: number;
  inserted: number;
  updated: number;
  archived: number;
  /** Contact images this run recognised. */
  ocrDone: number;
  /** Contact images this run set out to recognise. */
  ocrTotal: number;
  error: string | null;
}

export interface RunSyncOcrOptions {
  /** A test passes its own engine; otherwise `createEngine` makes one. */
  engine?: OcrEngine;
  createEngine?: () => OcrEngine;
  /** The cache key; the desktop facade defaults it to `OCR_ENGINE`. */
  engineVersion: string;
}

/** Everything the shared crawl needs from the platform. */
export interface RunSyncDeps {
  http: HttpPort;
  hash: HashPort;
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  pid?: number | null;
  log?: (line: string) => void;
  timeoutMs?: number;
  skipOcr?: boolean;
  ocr?: RunSyncOcrOptions;
}

function pageUrlOf(baseUrl: string, page: number): string {
  return page === 1 ? baseUrl : `${baseUrl}?page=${page}`;
}

/**
 * One attempt, then one retry per entry of `RETRY_DELAYS_MS`, waiting the
 * matching delay before each. The last error is thrown when every try failed.
 */
async function fetchWithRetries(
  http: HttpPort,
  url: string,
  timeoutMs: number,
  sleep: (ms: number) => Promise<void>,
  log: (line: string) => void,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) {
      const delay = RETRY_DELAYS_MS[attempt - 1];
      log(`retry ${attempt}/${RETRY_DELAYS_MS.length} for ${url} in ${delay} ms`);
      await sleep(delay);
    }
    try {
      return await http.getText(url, { timeoutMs });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Fills the database from the section, one page at a time.
 *
 * Takes the run lock, reads page 1 to learn how many pages the section claims,
 * then walks the rest. Cards are collected in memory and written only after the
 * whole crawl was parsed, so a broken page never leaves half a section in the
 * database.
 */
export async function runSync(
  repos: Repositories,
  deps: RunSyncDeps,
): Promise<SyncResult> {
  const now = deps.now ?? ((): Date => new Date());
  const sleep =
    deps.sleep ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const log = deps.log ?? ((): void => {});
  const baseUrl = deps.baseUrl ?? DEFAULT_BASE_URL;
  const pid = deps.pid === undefined ? null : deps.pid;
  const skipOcr = deps.skipOcr ?? false;
  const startedAt = now();

  let run: SyncRun;
  try {
    run = await repos.syncRuns.start(pid, startedAt);
  } catch (error) {
    // Another crawl holds the lock: go home before the site sees a request.
    if (!(error instanceof SyncLockedError)) throw error;
    log(`sync refused: ${error.message}`);
    return {
      status: "locked",
      runId: error.currentRunId,
      pagesTotal: null,
      pagesDone: 0,
      found: 0,
      inserted: 0,
      updated: 0,
      archived: 0,
      ocrDone: 0,
      ocrTotal: 0,
      error: error.message,
    };
  }
  log(`sync run ${run.id} started`);

  const cards = new Map<string, VacancyCard>();
  const failedPages: number[] = [];
  let totalCount = 0;
  let pagesTotal: number | null = null;
  let pagesDone = 0;
  // The page being read right now: a fatal error names it, not a counter.
  let currentPage = 1;

  try {
    const firstPage = parseListingPage(
      await fetchWithRetries(
        deps.http,
        pageUrlOf(baseUrl, 1),
        timeoutMs,
        sleep,
        log,
      ),
      baseUrl,
      startedAt,
    );
    totalCount = firstPage.totalCount;
    pagesTotal = firstPage.lastPage;
    pagesDone = 1;
    for (const card of firstPage.cards) cards.set(card.externalId, card);
    await repos.syncRuns.update(run.id, { pagesTotal, pagesDone, found: cards.size }, now());
    log(`page 1/${pagesTotal}: ${cards.size} vacancies, counter ${totalCount}`);

    for (let page = 2; page <= pagesTotal; page += 1) {
      currentPage = page;
      await sleep(PAGE_DELAY_MS);
      let html: string | null = null;
      try {
        html = await fetchWithRetries(
          deps.http,
          pageUrlOf(baseUrl, page),
          timeoutMs,
          sleep,
          log,
        );
      } catch (error) {
        // A page that never answered is a hole, not a change of markup.
        failedPages.push(page);
        log(`page ${page}/${pagesTotal} failed: ${(error as Error).message}`);
      }
      if (html !== null) {
        // A page that answered but does not parse is a change of markup: it
        // throws out of the crawl and fails the whole run.
        const listing = parseListingPage(html, baseUrl, startedAt);
        for (const card of listing.cards) cards.set(card.externalId, card);
        pagesDone += 1;
      }
      await repos.syncRuns.update(run.id, { pagesDone, found: cards.size }, now());
      log(`page ${page}/${pagesTotal}: ${cards.size} vacancies`);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const message = `page ${currentPage}: ${reason}`;
    await repos.syncRuns.finish(
      run.id,
      "failed",
      { pagesDone, found: cards.size, error: message },
      now(),
    );
    log(`sync run ${run.id} failed: ${message}`);
    return {
      status: "failed",
      runId: run.id,
      pagesTotal,
      pagesDone,
      found: cards.size,
      inserted: 0,
      updated: 0,
      archived: 0,
      ocrDone: 0,
      ocrTotal: 0,
      error: message,
    };
  }

  // A page that never answered leaves a hole in the section, and a crawl that
  // collected well under the counter covers an empty section: both are
  // `partial`, and nothing is archived, so a hole never looks like a removal.
  let status: "ok" | "partial" = "ok";
  let error: string | null = null;
  if (failedPages.length > 0) {
    status = "partial";
    error = `page ${failedPages.join(", ")} failed`;
  } else if (cards.size < MIN_COVERAGE_RATIO * totalCount) {
    status = "partial";
    error =
      `collected ${cards.size} of ${totalCount} vacancies, ` +
      `below ${MIN_COVERAGE_RATIO * 100}% of the counter`;
  }

  let inserted = 0;
  let updated = 0;
  let archived = 0;
  let ocrDone = 0;
  let ocrTotal = 0;
  let ocrError: string | null = null;

  const prepared: PreparedVacancy[] = [];
  // The contact images travel with the crawl: the database keeps only their
  // hash, and the pass needs the pixels.
  const images = new Map<string, Uint8Array>();

  // The write is one transaction: a failure rolls it back whole. The run is
  // still closed `failed`, or the lock would block every sync until the 30
  // minute stale takeover.
  try {
    for (const card of cards.values()) {
      prepared.push(await prepareVacancy(card, (input) => deps.hash.sha256Hex(input)));
    }
    for (const vacancy of prepared) {
      for (const contact of vacancy.contacts) images.set(contact.imageHash, contact.bytes);
    }
    await repos.transaction(async (tx) => {
      for (const vacancy of prepared) {
        const result = await tx.vacancies.upsert(vacancy, now());
        if (result.inserted) inserted += 1;
        else updated += 1;
      }
      // Only a complete pass may archive: a partial one saw a subset of the
      // section, so an absent vacancy proves nothing.
      if (status === "ok") archived = await tx.vacancies.archiveMissing(startedAt, now());
    });
  } catch (writeError) {
    const reason = writeError instanceof Error ? writeError.message : String(writeError);
    const message = `could not write the crawl: ${reason}`;
    await repos.syncRuns.finish(
      run.id,
      "failed",
      { pagesDone, found: cards.size, error: message },
      now(),
    );
    log(`sync run ${run.id} failed: ${message}`);
    return {
      status: "failed",
      runId: run.id,
      pagesTotal,
      pagesDone,
      found: cards.size,
      inserted: 0,
      updated: 0,
      archived: 0,
      ocrDone: 0,
      ocrTotal: 0,
      error: message,
    };
  }

  // Contact recognition runs outside the write transaction: it can take
  // minutes, and a slow pass must not hold the database for writing. A failure
  // here never changes the run status — the cards are already stored.
  if (!skipOcr && images.size > 0 && deps.ocr !== undefined) {
    let lastReported = 0;
    const pass = await runOcrPass(repos, {
      images,
      engine: deps.ocr.engine,
      createEngine: deps.ocr.createEngine,
      engineVersion: deps.ocr.engineVersion,
      onProgress: async (done, total) => {
        // One write per 25 images keeps the lock alive without hammering the
        // database with a row update per picture.
        if (done - lastReported < 25 && done !== total) return;
        lastReported = done;
        await repos.syncRuns.update(run.id, { ocrDone: done, ocrTotal: total }, now());
      },
    });
    ocrDone = pass.done;
    ocrTotal = pass.total;
    if (pass.error !== null) ocrError = `ocr: ${pass.error}`;
    log(
      `ocr: ${ocrDone}/${ocrTotal} images recognised${pass.failed ? `, ${pass.failed} failed` : ""}`,
    );
  }

  const runError =
    [error, ocrError].filter((part): part is string => part !== null).join("; ") || null;

  await repos.syncRuns.finish(
    run.id,
    status,
    {
      pagesDone,
      found: cards.size,
      inserted,
      updated,
      archived,
      ocrDone,
      ocrTotal,
      error: runError,
    },
    now(),
  );
  log(
    `sync run ${run.id} ${status}: ${pagesDone}/${pagesTotal} pages, ${cards.size} found, ` +
      `${inserted} inserted, ${updated} updated, ${archived} archived, ` +
      `ocr ${ocrDone}/${ocrTotal}`,
  );

  return {
    status,
    runId: run.id,
    pagesTotal,
    pagesDone,
    found: cards.size,
    inserted,
    updated,
    archived,
    ocrDone,
    ocrTotal,
    error: runError,
  };
}
