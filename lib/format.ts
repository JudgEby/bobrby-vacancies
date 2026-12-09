/**
 * Formatting for everything the owner reads: the site prints «9 декабря 18:45»
 * in local time, and the same shape is kept here.
 *
 * The time zone is fixed to Minsk rather than taken from the machine, so the
 * page reads the same on a laptop travelling abroad and so the tests do not
 * depend on where they run.
 */
export const DISPLAY_TIME_ZONE = "Europe/Minsk";

function partsOf(iso: string, options: Intl.DateTimeFormatOptions): Record<string, string> {
  const formatter = new Intl.DateTimeFormat("ru-RU", {
    timeZone: DISPLAY_TIME_ZONE,
    ...options,
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(iso))) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return parts;
}

/** `2026-12-09` in Minsk, for comparing two moments by their calendar day. */
function dayKey(iso: string): string {
  const parts = partsOf(iso, { year: "numeric", month: "2-digit", day: "2-digit" });
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dayAndMonth(iso: string): string {
  const parts = partsOf(iso, { day: "numeric", month: "long" });
  return `${parts.day} ${parts.month}`;
}

function clock(iso: string): string {
  const parts = partsOf(iso, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${parts.hour}:${parts.minute}`;
}

function yearOf(iso: string): string {
  return partsOf(iso, { year: "numeric" }).year;
}

/**
 * «9 декабря, 18:45» — the year is appended only when it differs from `now`,
 * because most listings are from the current year and the eye skips it.
 */
export function formatPublished(iso: string, now: Date): string {
  const year = yearOf(iso) === yearOf(now.toISOString()) ? "" : ` ${yearOf(iso)}`;
  return `${dayAndMonth(iso)}${year}, ${clock(iso)}`;
}

/**
 * «сегодня, 19:01» / «вчера, 19:01» / «1 декабря, 13:05» — how the header says
 * when the data was last checked.
 */
export function formatSyncMoment(iso: string, now: Date): string {
  const key = dayKey(iso);
  if (key === dayKey(now.toISOString())) return `сегодня, ${clock(iso)}`;
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (key === dayKey(yesterday.toISOString())) return `вчера, ${clock(iso)}`;
  return formatPublished(iso, now);
}

/** «1 вакансия», «2 вакансии», «938 вакансий». */
export function pluralVacancies(count: number): string {
  const tail = Math.abs(count) % 100;
  const last = tail % 10;
  if (tail >= 11 && tail <= 14) return `${count} вакансий`;
  if (last === 1) return `${count} вакансия`;
  if (last >= 2 && last <= 4) return `${count} вакансии`;
  return `${count} вакансий`;
}
