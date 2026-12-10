import { getDatabase } from "@/lib/db";
import { startSyncResponse } from "@/lib/sync-control";

/**
 * «Обновить»: starts the crawl as a detached process and answers at once, so
 * the browser is never held open for the minutes the crawl takes. Progress is
 * read from `sync_runs` by `GET /api/sync/status`.
 */
export async function POST(): Promise<Response> {
  return startSyncResponse(getDatabase());
}
