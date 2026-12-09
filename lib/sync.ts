import type Database from "better-sqlite3";

import { runOcrPass, type OcrEngine } from "./ocr";
import type { VacancyCard } from "./types";
import { parseListingPage } from "./parser";
import { archiveMissing, contactBytes, imageHashOf, upsertVacancy } from "./repository";
import { finishSyncRun, startSyncRun, SyncLockedError, updateSyncRun } from "./sync-runs";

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

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

/** Everything a caller may replace; the defaults talk to the live site. */
export interface SyncDeps {
  baseUrl?: string;
  fetchPage?: (url: string) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  pid?: number | null;
  log?: (line: string) => void;
  /** How long one request may take before it counts as failed. */
  timeoutMs?: number;
  /** Leaves the contact images unread; `npm run sync -- --no-ocr`. */
  skipOcr?: boolean;
  /** A test passes its own engine; the default is the real tesseract one. */
  ocr?: { engine?: OcrEngine; engineVersion?: string };
}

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

function pageUrlOf(baseUrl: string, page: number): string {
  return page === 1 ? baseUrl : `${baseUrl}?page=${page}`;
}

/** The real fetcher: one page, a browser user agent, a hard timeout. */
async function fetchPageFromSite(url: string, timeoutMs: number): Promise<string> {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

/**
 * One attempt, then one retry per entry of `RETRY_DELAYS_MS`, waiting the
 * matching delay before each. The last error is thrown when every try failed.
 */
async function fetchWithRetries(
  url: string,
  fetchPage: (url: string) => Promise<string>,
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
      return await fetchPage(url);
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
export async function runSync(db: Database.Database, deps: SyncDeps = {}): Promise<SyncResult> {
  const now = deps.now ?? ((): Date => new Date());
  const sleep =
    deps.sleep ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const fetchPage = deps.fetchPage ?? ((url: string) => fetchPageFromSite(url, timeoutMs));
  const log = deps.log ?? ((): void => {});
  const baseUrl = deps.baseUrl ?? DEFAULT_BASE_URL;
  const pid = deps.pid === undefined ? process.pid : deps.pid;
  const skipOcr = deps.skipOcr ?? false;
  const startedAt = now();

  let run;
  try {
    run = startSyncRun(db, pid, startedAt);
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
      await fetchWithRetries(pageUrlOf(baseUrl, 1), fetchPage, sleep, log),
      baseUrl,
      startedAt,
    );
    totalCount = firstPage.totalCount;
    pagesTotal = firstPage.lastPage;
    pagesDone = 1;
    for (const card of firstPage.cards) cards.set(card.externalId, card);
    updateSyncRun(db, run.id, { pagesTotal, pagesDone, found: cards.size }, now());
    log(`page 1/${pagesTotal}: ${cards.size} vacancies, counter ${totalCount}`);

    for (let page = 2; page <= pagesTotal; page += 1) {
      currentPage = page;
      await sleep(PAGE_DELAY_MS);
      let html: string | null = null;
      try {
        html = await fetchWithRetries(pageUrlOf(baseUrl, page), fetchPage, sleep, log);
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
      updateSyncRun(db, run.id, { pagesDone, found: cards.size }, now());
      log(`page ${page}/${pagesTotal}: ${cards.size} vacancies`);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const message = `page ${currentPage}: ${reason}`;
    finishSyncRun(db, run.id, "failed", { pagesDone, found: cards.size, error: message }, now());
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

  // The contact images travel with the crawl: the database keeps only their
  // hash, and the pass needs the pixels.
  const images = new Map<string, Buffer>();
  for (const card of cards.values()) {
    for (const contact of card.contacts) images.set(imageHashOf(contact), contactBytes(contact));
  }

  // The write is one transaction: a failure rolls it back whole. The run is
  // still closed `failed`, or the lock would block every sync until the 30
  // minute stale takeover.
  try {
    const write = db.transaction(() => {
      for (const card of cards.values()) {
        const result = upsertVacancy(db, card, now());
        if (result.inserted) inserted += 1;
        else updated += 1;
      }
      // Only a complete pass may archive: a partial one saw a subset of the
      // section, so an absent vacancy proves nothing.
      if (status === "ok") archived = archiveMissing(db, startedAt, now());
    });
    write();
  } catch (writeError) {
    const reason = writeError instanceof Error ? writeError.message : String(writeError);
    const message = `could not write the crawl: ${reason}`;
    finishSyncRun(db, run.id, "failed", { pagesDone, found: cards.size, error: message }, now());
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
  if (!skipOcr && images.size > 0) {
    let lastReported = 0;
    const pass = await runOcrPass(db, {
      images,
      engine: deps.ocr?.engine,
      engineVersion: deps.ocr?.engineVersion,
      onProgress: (done, total) => {
        // One write per 25 images keeps the lock alive without hammering the
        // database with a row update per picture.
        if (done - lastReported < 25 && done !== total) return;
        lastReported = done;
        updateSyncRun(db, run.id, { ocrDone: done, ocrTotal: total }, now());
      },
    });
    ocrDone = pass.done;
    ocrTotal = pass.total;
    if (pass.error !== null) ocrError = `ocr: ${pass.error}`;
    log(`ocr: ${ocrDone}/${ocrTotal} images recognised${pass.failed ? `, ${pass.failed} failed` : ""}`);
  }

  const runError = [error, ocrError].filter((part): part is string => part !== null).join("; ") || null;

  finishSyncRun(
    db,
    run.id,
    status,
    { pagesDone, found: cards.size, inserted, updated, archived, ocrDone, ocrTotal, error: runError },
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
