import { getDatabase } from "@/lib/db";
import { parseTextScale, setAutoSyncEnabled, setTextScalePercent } from "@/lib/settings";

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

const AUTO_SYNC_BODY = '{"autoSync": boolean}';
const TEXT_SCALE_BODY = '{"textScale": a percent on the 90-150 grid}';

/**
 * The two switches of the header and the vacancy page:
 * `{"autoSync": boolean}` turns the automatic refresh on or off, and
 * `{"textScale": percent}` sets the text size. Each body carries exactly one
 * key of the right type: an unknown key or another type is a 400, so a broken
 * caller cannot silently turn the refresh off or stretch the page.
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
  if (keys.length !== 1) {
    return fail(`body must be exactly ${AUTO_SYNC_BODY} or ${TEXT_SCALE_BODY}`, 400);
  }

  if (keys[0] === "autoSync") {
    const autoSync = (body as { autoSync?: unknown }).autoSync;
    if (typeof autoSync !== "boolean") {
      return fail(`body must be exactly ${AUTO_SYNC_BODY}`, 400);
    }
    setAutoSyncEnabled(getDatabase(), autoSync);
    return Response.json({ ok: true, autoSync });
  }

  if (keys[0] === "textScale") {
    const raw = (body as { textScale?: unknown }).textScale;
    const percent = typeof raw === "number" ? parseTextScale(String(raw)) : null;
    if (percent === null) {
      return fail(`body must be exactly ${TEXT_SCALE_BODY}`, 400);
    }
    setTextScalePercent(getDatabase(), percent);
    return Response.json({ ok: true, textScale: percent });
  }

  return fail(`body must be exactly ${AUTO_SYNC_BODY} or ${TEXT_SCALE_BODY}`, 400);
}
