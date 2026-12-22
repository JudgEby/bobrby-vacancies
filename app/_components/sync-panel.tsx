"use client";

import { useState } from "react";

import { useRuntime } from "@/app/_ui/runtime";
import { useSyncWatch, useSyncWatchContext, type SyncWatch } from "@/app/_ui/sync-watch";
import { describeLastRun, describeRunDetails } from "@/lib/sync-summary";
import { crawlProgress } from "@/lib/sync-progress";
import type { SyncRun } from "@/lib/sync-runs";

interface SyncPanelProps {
  autoSyncEnabled: boolean;
  autoSyncDue: boolean;
  /** The crawl holding the lock right now, as the server saw it. */
  currentRun: SyncRun | null;
  /** The newest run of any status; a running one is shown as progress instead. */
  lastRun: SyncRun | null;
  /** The server's clock, so a relative time renders the same on both sides. */
  serverNow: string;
  /** The first-run question is unanswered or the owner chose to sync: hold the automatic start. */
  autoStartBlocked?: boolean;
  /** The owner pressed «Обновить сейчас»: start once, whatever `autoSyncDue` says. */
  startNow?: boolean;
  /** The shared crawl watcher from the frame; standalone use falls back to its own. */
  watch?: SyncWatch;
}

/**
 * «Обновить», the progress bar and the last-run report.
 *
 * The frame owns the one watcher of the running crawl, so the panel and the
 * phone header strip show the same run and share one polling timer. A panel
 * rendered alone (in a test or another shell) starts its own watcher.
 */
export function SyncPanel(props: SyncPanelProps) {
  const { autoSyncEnabled, serverNow } = props;
  const { client } = useRuntime();
  const contextWatch = useSyncWatchContext();
  const ownWatch = useSyncWatch(props, {
    enabled: contextWatch === null && props.watch === undefined,
  });
  const watch = props.watch ?? contextWatch ?? ownWatch;

  const [autoSync, setAutoSync] = useState(autoSyncEnabled);
  const [switchPending, setSwitchPending] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  /** A press is in flight, or a crawl is already under way. */
  const busy = watch.starting || watch.current !== null;

  async function toggleAutoSync(enabled: boolean): Promise<void> {
    setSwitchPending(true);
    setSwitchError(null);
    try {
      await client.setAutoSync(enabled);
      setAutoSync(enabled);
    } catch {
      setSwitchError("Не удалось сохранить настройку. Попробуйте ещё раз.");
    } finally {
      setSwitchPending(false);
    }
  }

  const finished = watch.last !== null && watch.last.status !== "running" ? watch.last : null;
  const failed = finished?.status === "failed";
  const summary = describeLastRun(finished, new Date(serverNow));
  const progress = watch.current === null ? null : crawlProgress(watch.current);
  const label = busy ? "Обновляю…" : failed ? "Повторить" : "Обновить";
  const error = watch.error ?? switchError;

  return (
    <section className="sync-panel" aria-label="Сбор вакансий">
      <div className="sync-row">
        <button
          type="button"
          className="sync-button"
          disabled={busy}
          onClick={() => void watch.start()}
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
        watch.last === null && watch.current === null ? <p className="sync-empty">Ещё не собирали</p> : null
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
