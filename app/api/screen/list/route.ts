import { buildListPage } from "@/core/use-cases/list-page";
import { getRepositories } from "@/lib/repositories";

/**
 * The list screen's whole read model for the static SPA: the same function the
 * Next page calls, served over HTTP with the server's clock so the browser
 * prints dates the same way.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const now = new Date();
  const model = await buildListPage(
    getRepositories(),
    params.get("tab") ?? undefined,
    now,
    params.get("shown") ?? undefined,
    params.get("q") ?? undefined,
    params.get("tags") ?? undefined,
    params.get("tagsMode") ?? undefined,
  );
  return Response.json(
    { model, now: now.toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
