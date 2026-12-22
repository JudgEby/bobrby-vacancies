/** What the sync panel knows when deciding whether to start a crawl by itself. */
export interface AutoStartInput {
  /** A start already happened in this page load. */
  alreadyStarted: boolean;
  /** A crawl holds the lock right now. */
  running: boolean;
  /** The server's automatic-refresh rule said a crawl is due. */
  autoSyncDue: boolean;
  /** The first-run question is unanswered or the owner chose to sync. */
  autoStartBlocked: boolean;
  /** The owner pressed «Обновить сейчас» in the first-run question. */
  startNow: boolean;
}

/**
 * Whether `SyncPanel` starts a crawl on its own right now: at most one start
 * per page load, never while a crawl runs; an explicit «Обновить сейчас» starts
 * whatever the automatic switch says, otherwise the crawl starts only when due
 * and not held by the first-run question or a chosen sync.
 */
export function shouldAutoStart(input: AutoStartInput): boolean {
  if (input.alreadyStarted || input.running) return false;
  if (input.startNow) return true;
  return input.autoSyncDue && !input.autoStartBlocked;
}
