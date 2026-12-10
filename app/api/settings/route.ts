import { getDatabase } from "@/lib/db";
import { setAutoSyncEnabled } from "@/lib/settings";

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

/**
 * The «Обновлять автоматически» switch. The body is exactly
 * `{"autoSync": true|false}`: an unknown key or another type is a 400, so a
 * broken caller cannot silently turn the refresh off.
 */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("body must be JSON", 400);
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return fail("body must be an object", 400);
  }

  const keys = Object.keys(body);
  const autoSync = (body as { autoSync?: unknown }).autoSync;
  if (keys.length !== 1 || keys[0] !== "autoSync" || typeof autoSync !== "boolean") {
    return fail('body must be exactly {"autoSync": boolean}', 400);
  }

  setAutoSyncEnabled(getDatabase(), autoSync);
  return Response.json({ ok: true, autoSync });
}
