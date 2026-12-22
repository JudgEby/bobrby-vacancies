import type { SyncRun } from "./sync-runs";

type CrawlPhase = "ocr" | "first-page" | "pages";

function phaseOf(run: SyncRun): CrawlPhase {
  const pagesRead = run.pagesTotal !== null && run.pagesDone >= run.pagesTotal;
  if (pagesRead && run.ocrTotal > 0) return "ocr";
  return run.pagesTotal === null ? "first-page" : "pages";
}

function crawlPercent(run: SyncRun, phase: CrawlPhase): number | null {
  if (phase === "first-page") return null;
  return phase === "ocr"
    ? Math.round((run.ocrDone / run.ocrTotal) * 100)
    : Math.round((run.pagesDone / (run.pagesTotal ?? 1)) * 100);
}

/**
 * What the crawl progress bar shows: pages first, then the contact pass.
 * Every screen that draws a running crawl shares these texts.
 */
export function crawlProgress(run: SyncRun): { label: string; percent: number | null } {
  const phase = phaseOf(run);
  if (phase === "ocr") {
    return {
      label: `Распознаём контакты: ${run.ocrDone} из ${run.ocrTotal}`,
      percent: crawlPercent(run, phase),
    };
  }
  if (phase === "first-page") return { label: "Читаю первую страницу", percent: null };
  return {
    label: `Собираем: ${run.pagesDone} из ${run.pagesTotal} страниц`,
    percent: crawlPercent(run, phase),
  };
}

/** The one line a phone header strip shows while the crawl runs. */
export function crawlStripLine(run: SyncRun): string {
  const phase = phaseOf(run);
  const percent = crawlPercentText(crawlPercent(run, phase));
  if (phase === "ocr") {
    return `Распознаю контакты: ${run.ocrDone} из ${run.ocrTotal} · ${percent}`;
  }
  if (phase === "first-page") return "Обновляю: читаю первую страницу";
  return `Обновляю: ${run.pagesDone} из ${run.pagesTotal} страниц · ${percent}`;
}

/** «37%», or null when the share is not known yet. */
export function crawlPercentText(percent: number | null): string | null {
  return percent === null ? null : `${percent}%`;
}
