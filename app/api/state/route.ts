import { getDatabase } from "@/lib/db";
import { TagNotFoundError, UnknownVacancyError } from "@/lib/repository";
import { applyStateCommand, MissingEmployerError, parseStateCommand } from "@/lib/state";

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

/**
 * Every change the owner makes on the list goes through here: one JSON command
 * in, one status code out. A rejected body changes nothing, so the client can
 * report the failure and leave the card as the server rendered it.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("body must be JSON", 400);
  }

  const parsed = parseStateCommand(body);
  if (!parsed.ok) return fail(parsed.error, 400);

  try {
    applyStateCommand(getDatabase(), parsed.command);
  } catch (error) {
    if (error instanceof UnknownVacancyError) return fail("vacancy not found", 404);
    if (error instanceof MissingEmployerError) return fail("vacancy has no employer UNP", 409);
    if (error instanceof TagNotFoundError) return fail("tag not found", 404);
    throw error;
  }

  return Response.json({ ok: true });
}
