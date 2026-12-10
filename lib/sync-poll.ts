import type { SyncRun } from "./sync-runs";

/**
 * How long the panel waits for a spawned child to open its `sync_runs` row.
 * `node --import tsx` compiles the entry point on every start, so a second is
 * normal; twenty is a process that died before it could say anything.
 */
export const START_TIMEOUT_MS = 20_000;

/** What the panel knew before one status answer arrived. */
export interface PollBefore {
  /** A press is waiting for its run row to appear. */
  starting: boolean;
  /** When that press happened (ms since epoch), or null. */
  startedAtMs: number | null;
  /** A run was visible at the previous answer. */
  hadRun: boolean;
}

export interface StatusAnswer {
  current: SyncRun | null;
  last: SyncRun | null;
}

/** What the panel should do with one status answer. */
export interface PollAfter extends PollBefore {
  current: SyncRun | null;
  last: SyncRun | null;
  /** Ask again in a second. */
  poll: boolean;
  /** The run the panel was watching is gone: the list behind it changed. */
  refresh: boolean;
  error: string | null;
}

/**
 * Turns one `GET /api/sync/status` answer into the next state of the panel.
 *
 * Separated from the component because this is where the timing lives: a child
 * needs a moment before its row exists, so "no current run" means three
 * different things — still starting, finished, or never started at all.
 */
export function interpretStatus(before: PollBefore, answer: StatusAnswer, nowMs: number): PollAfter {
  const base = { ...before, last: answer.last };

  if (answer.current !== null) {
    // The row exists: the wait is over and the timeout no longer applies.
    return { ...base, current: answer.current, starting: false, startedAtMs: null, poll: true, refresh: false, error: null };
  }

  if (before.hadRun) {
    // The crawl the panel was drawing has ended; its result is in `last`.
    return { ...base, current: null, starting: false, startedAtMs: null, poll: false, refresh: true, error: null };
  }

  if (before.starting) {
    const waited = before.startedAtMs === null ? 0 : nowMs - before.startedAtMs;
    if (waited < START_TIMEOUT_MS) {
      return { ...base, current: null, poll: true, refresh: false, error: null };
    }
    return {
      ...base,
      current: null,
      starting: false,
      startedAtMs: null,
      poll: false,
      refresh: false,
      error: "Сбор не запустился: процесс завершился, не сообщив о себе.",
    };
  }

  return { ...base, current: null, poll: false, refresh: false, error: null };
}
