import { INTERRUPTED_ERROR } from "../domain/sync";
import type { SyncRun } from "../domain/sync";
import type { Repositories } from "../ports/repositories";

/**
 * Closes a run left `running` by an app that was killed while the crawl was
 * working. On Android there is no child process to ask: before the UI reads
 * status, any `running` row belongs to a dead run. The row is marked `failed`
 * with the interruption note carried in `error`, so the shared rule knows not
 * to wait the 15-minute retry pause after it; nothing is archived.
 */
export async function reconcileInterruptedRun(
  repos: Repositories,
  now: Date = new Date(),
): Promise<SyncRun | null> {
  const current = await repos.syncRuns.getCurrent();
  if (current === null) return null;
  await repos.syncRuns.finish(current.id, "failed", { error: INTERRUPTED_ERROR }, now);
  return {
    ...current,
    status: "failed",
    finishedAt: now.toISOString(),
    error: INTERRUPTED_ERROR,
  };
}
