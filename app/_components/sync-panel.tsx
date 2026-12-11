"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { rememberScroll } from "@/lib/scroll-anchor";
import { interpretStatus, type PollBefore, type StatusAnswer } from "@/lib/sync-poll";
import { describeLastRun, describeRunDetails } from "@/lib/sync-summary";
import type { SyncRun } from "@/lib/sync-runs";

/** How often the panel asks the server where the crawl is. */
const POLL_INTERVAL_MS = 1000;

interface SyncPanelProps {
  autoSyncEnabled: boolean;
  autoSyncDue: boolean;
  /** The crawl holding the lock right now, as the server saw it. */
  currentRun: SyncRun | null;
  /** The newest run of any status; a running one is shown as progress instead. */
  lastRun: SyncRun | null;
  /** The server's clock, so a relative time renders the same on both sides. */
  serverNow: string;
}

/** What the progress bar shows: pages first, then the contact pass. */
function progressOf(run: SyncRun): { label: string; percent: number | null } {
  const pagesRead = run.pagesTotal !== null && run.pagesDone >= run.pagesTotal;
  if (pagesRead && run.ocrTotal > 0) {
    return {
      label: `Распознаём контакты: ${run.ocrDone} из ${run.ocrTotal}`,
      percent: Math.round((run.ocrDone / run.ocrTotal) * 100),
    };
  }
  if (run.pagesTotal === null) return { label: "Читаю первую страницу", percent: null };
  return {
    label: `Собираем: ${run.pagesDone} из ${run.pagesTotal} страниц`,
    percent: Math.round((run.pagesDone / run.pagesTotal) * 100),
  };
}

/**
 * «Обновить», the progress bar and the last-run report.
 *
 * The crawl runs in its own process, so nothing here owns its progress: the
 * panel asks `GET /api/sync/status` once a second and draws the answer, and
 * reloads the list when the run it was drawing disappears. The decision what an
 * answer means lives in `interpretStatus`, because "no run right now" can be a
 * child that has not started yet, a finished crawl, or a dead one.
 */
export function SyncPanel({
  autoSyncEnabled,
  autoSyncDue,
  currentRun,
  lastRun,
  serverNow,
}: SyncPanelProps) {
  const router = useRouter();
  const [current, setCurrent] = useState<SyncRun | null>(currentRun);
  const [last, setLast] = useState<SyncRun | null>(lastRun);
  const [autoSync, setAutoSync] = useState(autoSyncEnabled);
  const [switchPending, setSwitchPending] = useState(false);
  const [starting, setStarting] = useState(false);
  const [polling, setPolling] = useState(currentRun !== null);
  const [error, setError] = useState<string | null>(null);

  /** A press is in flight, or a crawl is already under way. */
  const busy = starting || current !== null;

  const before = useRef<PollBefore>({
    starting: false,
    startedAtMs: null,
    hadRun: currentRun !== null,
  });
  const autoStarted = useRef(false);

  const start = useCallback(async (): Promise<void> => {
    before.current = { starting: true, startedAtMs: Date.now(), hadRun: false };
    setStarting(true);
    setError(null);
    try {
      const response = await fetch("/api/sync", { method: "POST" });
      if (response.status === 409) {
        // Someone else's crawl is running: stop waiting for our own row and let
        // the polling below draw theirs.
        before.current = { starting: false, startedAtMs: null, hadRun: false };
        setStarting(false);
        setError("Сбор уже идёт — дождитесь, пока он закончится.");
        setPolling(true);
        return;
      }
      if (!response.ok) {
        before.current = { starting: false, startedAtMs: null, hadRun: false };
        setStarting(false);
        setError("Не удалось запустить сбор. Попробуйте ещё раз.");
        return;
      }
      // Accepted: the child writes its run row a moment later and the polling
      // below picks it up.
      setPolling(true);
    } catch {
      before.current = { starting: false, startedAtMs: null, hadRun: false };
      setStarting(false);
      setError("Не удалось запустить сбор. Попробуйте ещё раз.");
    }
  }, []);

  // Polling: one answer now, then one per second while a crawl is worth drawing.
  useEffect(() => {
    if (!polling) return;

    let stopped = false;
    let inFlight = false;

    const tick = async (): Promise<void> => {
      if (inFlight || stopped) return;
      inFlight = true;
      try {
        const response = await fetch("/api/sync/status", { cache: "no-store" });
        if (!response.ok || stopped) return;
        const answer = (await response.json()) as StatusAnswer;
        const next = interpretStatus(before.current, answer, Date.now());
        before.current = {
          starting: next.starting,
          startedAtMs: next.startedAtMs,
          hadRun: next.current !== null,
        };
        setCurrent(next.current);
        setLast(next.last);
        setStarting(next.starting);
        if (next.error !== null) setError(next.error);
        if (next.refresh) {
          // The refresh may scroll the document to the top (vercel/next.js#98323).
          rememberScroll();
          router.refresh();
        }
        if (!next.poll) setPolling(false);
      } catch {
        // A missed poll is not a failure: the next one a second later asks again.
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const timer = setInterval(() => void tick(), POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [polling, router]);

  // One automatic start per page load, and only when the server says it is due.
  useEffect(() => {
    if (!autoSyncDue || autoStarted.current || currentRun !== null) return;
    autoStarted.current = true;
    void start();
  }, [autoSyncDue, currentRun, start]);

  async function toggleAutoSync(enabled: boolean): Promise<void> {
    setSwitchPending(true);
    setError(null);
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ autoSync: enabled }),
      });
      if (!response.ok) {
        setError("Не удалось сохранить настройку. Попробуйте ещё раз.");
        return;
      }
      setAutoSync(enabled);
    } catch {
      setError("Не удалось сохранить настройку. Попробуйте ещё раз.");
    } finally {
      setSwitchPending(false);
    }
  }

  const finished = last !== null && last.status !== "running" ? last : null;
  const failed = finished?.status === "failed";
  const summary = describeLastRun(finished, new Date(serverNow));
  const progress = current === null ? null : progressOf(current);
  const label = busy ? "Обновляю…" : failed ? "Повторить" : "Обновить";

  return (
    <section className="sync-panel" aria-label="Сбор вакансий">
      <div className="sync-row">
        <button
          type="button"
          className="sync-button"
          disabled={busy}
          onClick={() => void start()}
        >
          {label}
        </button>
        <label className="sync-switch">
          <input
            type="checkbox"
            checked={autoSync}
            disabled={switchPending}
            onChange={(event) => void toggleAutoSync(event.target.checked)}
          />
          Обновлять автоматически
        </label>
      </div>

      {progress === null ? null : (
        <div className="sync-progress">
          <div
            className={progress.percent === null ? "sync-bar is-indeterminate" : "sync-bar"}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent ?? undefined}
          >
            <span className="sync-bar-fill" style={{ width: `${progress.percent ?? 0}%` }} />
          </div>
          <p className="sync-progress-label" aria-live="polite">
            {progress.label}
          </p>
        </div>
      )}

      {summary === null ? (
        last === null && current === null ? <p className="sync-empty">Ещё не собирали</p> : null
      ) : (
        <details className="sync-last">
          <summary>{summary}</summary>
          {finished === null ? null : (
            <ul className="sync-details">
              {describeRunDetails(finished).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {failed && finished?.error ? <p className="sync-reason">{finished.error}</p> : null}
        </details>
      )}

      {error !== null ? (
        <p className="sync-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
