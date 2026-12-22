"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { errorStatus } from "@/app/_data/app-data";
import { useRuntime } from "@/app/_ui/runtime";
import { rememberScroll } from "@/lib/scroll-anchor";
import { shouldAutoStart } from "@/lib/sync-auto-start";
import { interpretStatus, type PollBefore } from "@/lib/sync-poll";
import type { SyncRun } from "@/lib/sync-runs";

/** How often the watch asks the server where the crawl is. */
const POLL_INTERVAL_MS = 1000;

export interface SyncWatchOptions {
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
}

export interface SyncWatch {
  current: SyncRun | null;
  last: SyncRun | null;
  starting: boolean;
  error: string | null;
  start(): void;
}

/**
 * One crawl watcher for the whole frame.
 *
 * The crawl runs in its own process, so nothing here owns its progress: the
 * watch asks `GET /api/sync/status` once a second and draws the answer, and
 * reloads the list when the run it was drawing disappears. The panel and the
 * phone header strip share this one timer, so the crawl never polls twice.
 */
export function useSyncWatch(
  options: SyncWatchOptions,
  settings?: { enabled?: boolean },
): SyncWatch {
  const enabled = settings?.enabled !== false;
  const { autoSyncDue, currentRun, lastRun, autoStartBlocked = false, startNow = false } = options;
  const { client, refresh } = useRuntime();
  const [current, setCurrent] = useState<SyncRun | null>(currentRun);
  const [last, setLast] = useState<SyncRun | null>(lastRun);
  const [starting, setStarting] = useState(false);
  const [polling, setPolling] = useState(currentRun !== null);
  const [error, setError] = useState<string | null>(null);

  const before = useRef<PollBefore>({
    starting: false,
    startedAtMs: null,
    hadRun: currentRun !== null,
  });
  const autoStarted = useRef(false);

  const start = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    before.current = { starting: true, startedAtMs: Date.now(), hadRun: false };
    setStarting(true);
    setError(null);
    try {
      await client.startSync();
      // Accepted: the child writes its run row a moment later and the polling
      // below picks it up.
      setPolling(true);
    } catch (cause) {
      before.current = { starting: false, startedAtMs: null, hadRun: false };
      setStarting(false);
      if (errorStatus(cause) === 409) {
        // Someone else's crawl is running: stop waiting for our own row and let
        // the polling below draw theirs.
        setError("Сбор уже идёт — дождитесь, пока он закончится.");
        setPolling(true);
        return;
      }
      setError("Не удалось запустить сбор. Попробуйте ещё раз.");
    }
  }, [client, enabled]);

  // Polling: one answer now, then one per second while a crawl is worth drawing.
  useEffect(() => {
    if (!enabled || !polling) return;

    let stopped = false;
    let inFlight = false;

    const tick = async (): Promise<void> => {
      if (inFlight || stopped) return;
      inFlight = true;
      try {
        const answer = await client.syncStatus();
        if (stopped) return;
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
          refresh();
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
  }, [enabled, polling, refresh, client]);

  // One start per page load: «Обновить сейчас» starts at once, even with the
  // automatic switch off; otherwise only when due and not held by the
  // unanswered first-run question (or by a chosen sync for this session).
  useEffect(() => {
    if (!enabled) return;
    const shouldStart = shouldAutoStart({
      alreadyStarted: autoStarted.current,
      running: currentRun !== null,
      autoSyncDue,
      autoStartBlocked,
      startNow,
    });
    if (!shouldStart) return;
    autoStarted.current = true;
    void start();
  }, [enabled, autoStartBlocked, autoSyncDue, startNow, currentRun, start]);

  if (!enabled) {
    return {
      current: options.currentRun,
      last: options.lastRun,
      starting: false,
      error: null,
      start: () => {},
    };
  }

  return { current, last, starting, error, start };
}

const SyncWatchContext = createContext<SyncWatch | null>(null);

export function SyncWatchProvider({
  value,
  children,
}: {
  value: SyncWatch;
  children: ReactNode;
}) {
  return <SyncWatchContext.Provider value={value}>{children}</SyncWatchContext.Provider>;
}

export function useSyncWatchContext(): SyncWatch | null {
  return useContext(SyncWatchContext);
}
