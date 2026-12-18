import { buildDetailPage } from "@/core/use-cases/detail-page";
import { getRepositories } from "@/lib/repositories";

/**
 * One vacancy in full for the static SPA: the same function the Next detail
 * page calls, served over HTTP. A missing or malformed id is a 404.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const now = new Date();
  const model = await buildDetailPage(getRepositories(), id, now);
  if (model === null) return Response.json({ error: "vacancy not found" }, { status: 404 });
  return Response.json(
    { model, now: now.toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
