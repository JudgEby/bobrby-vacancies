import { TagNameTakenError, UndoNotFoundError } from "@/core/domain/errors";
import { undoAction } from "@/core/use-cases/undo";
import { getRepositories } from "@/lib/repositories";
import { parseUndoId } from "@/lib/state";
import { TAG_NAME_TAKEN_MESSAGE } from "@/lib/tags";

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

/**
 * Undoes one chip of the strip. The chip carries its own inverse, so the body is
 * only its id; the answer is the same for a status, a hide and a restore.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("body must be JSON", 400);
  }

  const parsed = parseUndoId(body);
  if (!parsed.ok) return fail(parsed.error, 400);

  try {
    await undoAction(getRepositories(), parsed.id);
  } catch (error) {
    if (error instanceof UndoNotFoundError) return fail("action not found", 404);
    // The tag was created again under the same name: bringing the old one back
    // would either collide or, worse, take over the new one's cards.
    if (error instanceof TagNameTakenError) return fail(TAG_NAME_TAKEN_MESSAGE, 409);
    throw error;
  }

  return Response.json({ ok: true });
}
