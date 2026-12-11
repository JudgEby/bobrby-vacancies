import { getDatabase } from "@/lib/db";
import { cancelSync } from "@/lib/sync-control";

/**
 * The desktop app calls this before it quits while a crawl is running, so the
 * crawl child stops and its lock row is closed instead of blocking the next
 * launch for half an hour. Ordinary users never reach this route from the page.
 */
export async function POST(): Promise<Response> {
  return Response.json(cancelSync(getDatabase()));
}
