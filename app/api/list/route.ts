import { listWindow } from "@/core/use-cases/list-window";
import { getRepositories } from "@/lib/repositories";

/**
 * One page of the list for the endless scroll. The page itself renders the
 * first `?shown` cards on the server; this route serves every page after that,
 * so a tab with 900 vacancies never travels as one answer.
 */
export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const result = await listWindow(getRepositories(), {
    tab: params.get("tab") ?? undefined,
    q: params.get("q") ?? undefined,
    tags: params.get("tags") ?? undefined,
    tagsMode: params.get("tagsMode") ?? undefined,
    offset: params.get("offset"),
    limit: params.get("limit"),
  });
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
  return Response.json(
    { items: result.items, total: result.total },
    { headers: { "cache-control": "no-store" } },
  );
}
