import type { SyncStatus } from "../core/use-cases/sync-status";

/** What the frame knows about the base when the app opens its first screen. */
export interface FirstRunInput {
  /** The shell's side of the device sync; absent in a plain browser. */
  deviceSyncRole?: "host" | "guest";
  /** Live vacancies in the base: «N вакансий в базе». */
  total: number;
  sync: Pick<SyncStatus, "last" | "current">;
}

/**
 * Whether the first-run question should open: an app with device sync, an
 * empty base, and not a single crawl ever recorded — a real choice between
 * collecting now or taking the base from the other device.
 */
export function needsFirstRunChoice(input: FirstRunInput): boolean {
  return (
    input.deviceSyncRole !== undefined &&
    input.total === 0 &&
    input.sync.last === null &&
    input.sync.current === null
  );
}

/** What the sidebar decided about the first-run question. */
export type FirstRunChoice = "question" | "update" | "sync" | null;

/** The `SyncPanel` props the sidebar passes for each first-run state. */
export function panelAutoStart(choice: FirstRunChoice): {
  autoStartBlocked: boolean;
  startNow: boolean;
} {
  return {
    autoStartBlocked: choice === "question" || choice === "sync",
    startNow: choice === "update",
  };
}
