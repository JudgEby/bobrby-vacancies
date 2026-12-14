import { getDatabase } from "@/lib/db";
import { resolveTab } from "@/lib/list-page";
import { parseLimit, parseOffset } from "@/lib/list-paging";
import { countVacancies, listVacancies, resolveTagFilter } from "@/lib/repository";
import { parseSearchQuery } from "@/lib/search";

/**
 * One page of the list for the endless scroll. The page itself renders the
 * first `?shown` cards on the server; this route serves every page after that,
 * so a tab with 900 vacancies never travels as one answer.
 */
export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;

  const offset = parseOffset(params.get("offset"));
  if (offset === null) {
    return Response.json({ error: "offset must be a whole number" }, { status: 400 });
  }

  const limit = parseLimit(params.get("limit"));
  if (limit === null) {
    return Response.json({ error: "limit must be a whole number" }, { status: 400 });
  }

  const db = getDatabase();
  const tab = resolveTab(params.get("tab") ?? undefined);
  const search = parseSearchQuery(params.get("q") ?? undefined);
  const filter = resolveTagFilter(
    db,
    params.get("tags") ?? undefined,
    params.get("tagsMode") ?? undefined,
  );
  const now = new Date();
  return Response.json(
    {
      items: listVacancies(db, tab, now, { limit, offset, search, filter }),
      total: countVacancies(db, tab, now, search, filter),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
