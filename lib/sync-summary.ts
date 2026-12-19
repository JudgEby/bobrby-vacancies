import { isInterruptedRun } from "../core/domain/sync";
import { formatSyncMoment } from "./format";
import type { SyncRun, SyncRunStatus } from "./sync-runs";

/** How the owner reads the outcome of a crawl, in one word. */
export function syncOutcomeLabel(status: SyncRunStatus): string {
  switch (status) {
    case "ok":
      return "успешно";
    case "partial":
      return "частично";
    case "failed":
      return "не удался";
    case "running":
      return "идёт";
  }
}

/**
 * «42 с», «2 мин 12 с», «1 ч 9 мин» — how long a crawl took. A run that has not
 * finished, or one whose finish is before its start because the machine clock
 * jumped, has no meaningful duration.
 */
export function formatSyncDuration(fromIso: string, toIso: string | null): string | null {
  if (toIso === null) return null;
  const totalSeconds = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  if (totalSeconds < 60) return `${totalSeconds} с`;

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds === 0 ? `${minutes} мин` : `${minutes} мин ${seconds} с`;

  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes === 0 ? `${hours} ч` : `${hours} ч ${restMinutes} мин`;
}

/**
 * The one line under the «Обновить» button: when the last crawl ran, whether it
 * worked, what it collected and how much of the section it covered.
 */
export function describeLastRun(run: SyncRun | null, now: Date): string | null {
  if (run === null) return null;

  if (run.status === "running") {
    const progress =
      run.pagesTotal === null ? "читаю первую страницу" : `${run.pagesDone} из ${run.pagesTotal} страниц`;
    return `Сбор идёт · ${progress}`;
  }

  const when = run.finishedAt === null ? "время неизвестно" : formatSyncMoment(run.finishedAt, now);
  if (run.status === "failed") {
    return isInterruptedRun(run)
      ? `Последний сбор: ${when} — прерван`
      : `Последний сбор: ${when} — не удался`;
  }

  const pages = run.pagesTotal === null ? "" : ` · страниц ${run.pagesDone} из ${run.pagesTotal}`;
  return `Последний сбор: ${when} — ${syncOutcomeLabel(run.status)} · найдено ${run.found}${pages}`;
}

/**
 * The lines behind the summary: what the run did with each vacancy and with the
 * contact images. A failed run stored nothing, so its zero counters are left
 * out rather than shown as if the section had been empty.
 */
export function describeRunDetails(run: SyncRun): string[] {
  const lines: string[] = [];
  if (run.pagesTotal !== null) lines.push(`страниц: ${run.pagesDone} из ${run.pagesTotal}`);
  lines.push(`найдено вакансий: ${run.found}`);

  if (run.status === "ok" || run.status === "partial") {
    lines.push(`новых: ${run.inserted}, обновлено: ${run.updated}, в архив: ${run.archived}`);
  }
  if (run.ocrTotal > 0) lines.push(`контакты: ${run.ocrDone} из ${run.ocrTotal}`);

  const duration = formatSyncDuration(run.startedAt, run.finishedAt);
  if (duration !== null) lines.push(`заняло ${duration}`);
  return lines;
}
