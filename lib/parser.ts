/**
 * Thrown when the saved page does not look like a vacancy list any more: a
 * missing mandatory field, a missing counter, or no cards at all. The sync
 * process relies on this: an empty result must never be mistaken for an empty
 * section.
 */
export class ParserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParserError";
  }
}

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

const DATE_RE = /^(\d{1,2})\s+([а-яё]+)(?:\s+(\d{1,2}):(\d{2}))?$/u;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Turns the site's date ("9 декабря 15:26", no year) into a Date in local time.
 * The year is the current one, unless that would land more than a day in the
 * future — then the previous year is used.
 */
export function parsePublishedDate(raw: string, now: Date): Date {
  const normalised = raw.trim().replace(/\s+/g, " ").toLowerCase();
  const match = DATE_RE.exec(normalised);
  if (!match) {
    throw new ParserError(`unrecognised publication date: ${raw}`);
  }

  const day = Number(match[1]);
  const monthIndex = MONTHS.indexOf(match[2]);
  if (monthIndex === -1 || day < 1 || day > 31) {
    throw new ParserError(`unrecognised publication date: ${raw}`);
  }

  const hours = match[3] === undefined ? 0 : Number(match[3]);
  const minutes = match[4] === undefined ? 0 : Number(match[4]);
  if (hours > 23 || minutes > 59) {
    throw new ParserError(`unrecognised publication date: ${raw}`);
  }

  let candidate = new Date(now.getFullYear(), monthIndex, day, hours, minutes);
  if (candidate.getTime() - now.getTime() > DAY_MS) {
    candidate = new Date(now.getFullYear() - 1, monthIndex, day, hours, minutes);
  }
  return candidate;
}
