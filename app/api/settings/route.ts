import {
  AUTO_SYNC_KEY,
  parseTextScale,
  parseTheme,
  TEXT_SCALE_KEY,
  THEME_KEY,
} from "@/core/domain/settings";
import { getRepositories } from "@/lib/repositories";

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

const AUTO_SYNC_BODY = '{"autoSync": boolean}';
const TEXT_SCALE_BODY = '{"textScale": a percent on the 90-150 grid}';
const THEME_BODY = '{"theme": a palette id}';

/**
 * The switches of the header, the vacancy page and the settings view:
 * `{"autoSync": boolean}` turns the automatic refresh on or off,
 * `{"textScale": percent}` sets the text size and `{"theme": id}` picks the
 * palette. Each body carries exactly one key of the right type: an unknown
 * key or another type is a 400, so a broken caller cannot silently turn the
 * refresh off, stretch the page or paint the app with an unknown theme.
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
    return fail(`body must be exactly ${AUTO_SYNC_BODY}, ${TEXT_SCALE_BODY} or ${THEME_BODY}`, 400);
  }

  const repos = getRepositories();
  const now = new Date();

  if (keys[0] === "autoSync") {
    const autoSync = (body as { autoSync?: unknown }).autoSync;
    if (typeof autoSync !== "boolean") {
      return fail(`body must be exactly ${AUTO_SYNC_BODY}`, 400);
    }
    await repos.settings.set(AUTO_SYNC_KEY, autoSync ? "1" : "0", now);
    return Response.json({ ok: true, autoSync });
  }

  if (keys[0] === "textScale") {
    const raw = (body as { textScale?: unknown }).textScale;
    const percent = typeof raw === "number" ? parseTextScale(String(raw)) : null;
    if (percent === null) {
      return fail(`body must be exactly ${TEXT_SCALE_BODY}`, 400);
    }
    await repos.settings.set(TEXT_SCALE_KEY, String(percent), now);
    return Response.json({ ok: true, textScale: percent });
  }

  if (keys[0] === "theme") {
    const raw = (body as { theme?: unknown }).theme;
    const theme = typeof raw === "string" ? parseTheme(raw) : null;
    if (theme === null) {
      return fail(`body must be exactly ${THEME_BODY}`, 400);
    }
    await repos.settings.set(THEME_KEY, theme, now);
    return Response.json({ ok: true, theme });
  }

  return fail(`body must be exactly ${AUTO_SYNC_BODY}, ${TEXT_SCALE_BODY} or ${THEME_BODY}`, 400);
}
