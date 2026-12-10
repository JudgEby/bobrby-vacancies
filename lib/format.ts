/**
 * Formatting for everything the owner reads: the site prints «9 декабря 18:45»
 * in local time, and the same shape is kept here.
 *
 * The time zone is fixed to Minsk rather than taken from the machine, so the
 * page reads the same on a laptop travelling abroad and so the tests do not
 * depend on where they run. The formatters are module constants: the list
 * screen formats a date on every one of ~940 cards, and building an
 * `Intl.DateTimeFormat` per call costs more than the formatting itself.
 */
export const DISPLAY_TIME_ZONE = "Europe/Minsk";

const DAY_AND_MONTH = new Intl.DateTimeFormat("ru-RU", {
  timeZone: DISPLAY_TIME_ZONE,
  day: "numeric",
  month: "long",
});

const CLOCK = new Intl.DateTimeFormat("ru-RU", {
  timeZone: DISPLAY_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const YEAR = new Intl.DateTimeFormat("en-GB", {
  timeZone: DISPLAY_TIME_ZONE,
  year: "numeric",
});

const DAY_KEY = new Intl.DateTimeFormat("en-GB", {
  timeZone: DISPLAY_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function valuesOf(formatter: Intl.DateTimeFormat, iso: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(iso))) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  return values;
}

function dayAndMonth(iso: string): string {
  const values = valuesOf(DAY_AND_MONTH, iso);
  return `${values.day} ${values.month}`;
}

function clock(iso: string): string {
  const values = valuesOf(CLOCK, iso);
  return `${values.hour}:${values.minute}`;
}

function yearOf(iso: string): string {
  return valuesOf(YEAR, iso).year;
}

/** `2026-12-09` in Minsk, for comparing two moments by their calendar day. */
function dayKey(iso: string): string {
  const values = valuesOf(DAY_KEY, iso);
  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * «9 декабря, 18:45» — the year is appended only when it differs from `now`,
 * because most listings are from the current year and the eye skips it.
 */
export function formatPublished(iso: string, now: Date): string {
  return `${formatDayMonth(iso, now)}, ${clock(iso)}`;
}

/** «5 декабря» / «5 января 2025» — the same date without the clock. */
export function formatDayMonth(iso: string, now: Date): string {
  const year = yearOf(iso);
  const suffix = year === yearOf(now.toISOString()) ? "" : ` ${year}`;
  return `${dayAndMonth(iso)}${suffix}`;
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

const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight of a `2026-12-09` key, so two Minsk days differ by whole days. */
function dayKeyMs(key: string): number {
  const [year, month, day] = key.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function pluralDays(count: number): string {
  const tail = count % 100;
  const last = count % 10;
  if (tail >= 11 && tail <= 14) return "дней";
  if (last === 1) return "день";
  if (last >= 2 && last <= 4) return "дня";
  return "дней";
}

/**
 * «сегодня», «вчера», «5 дней назад» — how long ago, counted in Minsk calendar
 * days: a moment still ahead (a clock skew on another machine) reads «сегодня»
 * rather than a negative count.
 */
export function formatDaysAgo(iso: string, now: Date): string {
  const days = Math.round(
    (dayKeyMs(dayKey(now.toISOString())) - dayKeyMs(dayKey(iso))) / DAY_MS,
  );
  if (days <= 0) return "сегодня";
  if (days === 1) return "вчера";
  return `${days} ${pluralDays(days)} назад`;
}
