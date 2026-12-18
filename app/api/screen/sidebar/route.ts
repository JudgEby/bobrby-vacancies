import { buildSidebar } from "@/core/use-cases/sidebar";
import { getRepositories } from "@/lib/repositories";

/**
 * The sidebar's read model for the static SPA: the same function the Next
 * layout calls, served over HTTP.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const now = new Date();
  const model = await buildSidebar(getRepositories(), now);
  return Response.json(
    { model, now: now.toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
