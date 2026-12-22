"use client";

import { crawlProgress, crawlStripLine } from "@/lib/sync-progress";
import type { SyncRun } from "@/lib/sync-runs";

export interface CrawlStripProps {
  /** The crawl holding the lock right now, or null when nothing runs. */
  run: SyncRun | null;
  onOpen: () => void;
}

/**
 * The phone header strip: a thin bar and one line about the running crawl.
 * CSS hides it on desktop, where the sidebar panel already shows progress.
 * A press opens the menu drawer with the full panel.
 */
export function CrawlStrip({ run, onOpen }: CrawlStripProps) {
  if (run === null) return null;
  const progress = crawlProgress(run);
  return (
    <button type="button" className="crawl-strip" onClick={onOpen}>
      <span
        className={progress.percent === null ? "crawl-strip-bar is-indeterminate" : "crawl-strip-bar"}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent ?? undefined}
      >
        <span style={{ width: `${progress.percent ?? 0}%` }} />
      </span>
      <span className="crawl-strip-label">{crawlStripLine(run)}</span>
    </button>
  );
}
