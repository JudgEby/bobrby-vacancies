import { buildSyncStatus } from "@/core/use-cases/sync-status";
import { getRepositories } from "@/lib/repositories";

/**
 * The run in progress and the last finished one, polled once a second by the
 * sync panel. The answer is read from SQLite on every call and must never be
 * served from a cache: a progress bar that jumps backwards is worse than none.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json(await buildSyncStatus(getRepositories()), {
    headers: { "cache-control": "no-store" },
  });
}
