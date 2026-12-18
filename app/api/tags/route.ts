import { TagNameTakenError, TagNotFoundError, UnknownVacancyError } from "@/core/domain/errors";
import { getRepositories } from "@/lib/repositories";
import { applyTagCommand, parseTagCommand } from "@/lib/tag-commands";
import { TAG_NAME_TAKEN_MESSAGE } from "@/lib/tags";

export const dynamic = "force-dynamic";

/**
 * The tag dictionary: every tag with how many vacancies carry it. Read by the
 * card's menu and by the settings, so both show the same words and colours.
 */
export async function GET(): Promise<Response> {
  const repos = getRepositories();
  return Response.json(
    { tags: await repos.tags.list() },
    { headers: { "cache-control": "no-store" } },
  );
}

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

/**
 * One change to the dictionary: create (from the settings or from a card's
 * menu), rename, recolour. A rejected body changes nothing.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("body must be JSON", 400);
  }

  const parsed = parseTagCommand(body);
  if (!parsed.ok) return fail(parsed.error, 400);

  try {
    const tag = await applyTagCommand(getRepositories(), parsed.command);
    if (parsed.command.action === "delete") return Response.json({ ok: true });
    return Response.json({ tag }, { status: parsed.command.action === "create" ? 201 : 200 });
  } catch (error) {
    if (error instanceof TagNameTakenError) return fail(TAG_NAME_TAKEN_MESSAGE, 409);
    if (error instanceof TagNotFoundError) return fail("tag not found", 404);
    if (error instanceof UnknownVacancyError) return fail("vacancy not found", 404);
    throw error;
  }
}
