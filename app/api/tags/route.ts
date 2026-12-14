import { getDatabase } from "@/lib/db";
import { listTags } from "@/lib/repository";

export const dynamic = "force-dynamic";

/**
 * The tag dictionary: every tag with how many vacancies carry it. Read by the
 * card's menu and by the settings, so both show the same words and colours.
 */
export async function GET(): Promise<Response> {
  return Response.json(
    { tags: listTags(getDatabase()) },
    { headers: { "cache-control": "no-store" } },
  );
}
