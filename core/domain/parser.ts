import { load, type Cheerio } from "cheerio";
import type { Element } from "domhandler";
import type { ContactImage, ListingPage, VacancyCard } from "./types";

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

  const build = (year: number) => new Date(year, monthIndex, day, hours, minutes);
  let candidate = build(now.getFullYear());
  if (candidate.getTime() - now.getTime() > DAY_MS) {
    candidate = build(now.getFullYear() - 1);
  }
  // A day the month does not have (31 February, 29 February of a common year)
  // rolls over silently; refuse it instead of storing a shifted date.
  if (candidate.getMonth() !== monthIndex || candidate.getDate() !== day) {
    throw new ParserError(`unrecognised publication date: ${raw}`);
  }
  return candidate;
}

const BASE64_DATA_URI = /^data:\s*image\/[\w.+-]+;base64,(.*)$/is;

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function textOf(node: Cheerio<Element>): string {
  return collapse(node.text());
}

/**
 * Joins the readable text of a card description: line breaks survive, tags do
 * not, entities are decoded.
 */
function htmlToText(html: string): string {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|ul|ol)>/gi, "\n");
  const $fragment = load(`<body>${withBreaks}</body>`);
  return $fragment("body")
    .text()
    .split("\n")
    .map((line) => collapse(line))
    .filter((line) => line.length > 0)
    .join("\n");
}

function base64Of(src: string): string | null {
  const match = BASE64_DATA_URI.exec(src);
  return match ? match[1].trim() : null;
}

/**
 * Turns the card's link into an absolute web address. A scheme other than
 * http(s) is refused the same way as a broken link: the page renders these
 * hrefs directly, and a `javascript:` address from a tampered page has no place
 * in a vacancy card.
 */
function resolveUrl(href: string, baseUrl: string, externalId: string): string {
  let url: URL;
  try {
    url = new URL(href, baseUrl);
  } catch {
    throw new ParserError(`card ${externalId} has an unusable link: ${href}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ParserError(`card ${externalId} has a non-web link: ${href}`);
  }
  return url.toString();
}

function titleOf(anchor: Cheerio<Element>): string {
  // The site marks some listings with a trailing <em>*</em>; it is not part of
  // the title.
  const titleNode = anchor.clone();
  const marks = titleNode.find("em");
  marks.each((index) => {
    const mark = marks.eq(index);
    if (mark.text().trim() === "*") {
      mark.remove();
    }
  });
  return collapse(titleNode.text());
}

function operatorOf(wrapper: Cheerio<Element>): string | null {
  const classes = (wrapper.attr("class") ?? "").split(/\s+/);
  return classes.find((name) => name.length > 0 && name !== "null-phone") ?? null;
}

/**
 * Reads one vacancy card. Throws `ParserError` when the card lost the listing
 * number, the title with its link, or the publication date.
 */
export function parseCard(
  el: Cheerio<Element>,
  baseUrl: string,
  now: Date = new Date(),
): VacancyCard {
  if (el.length === 0) {
    throw new ParserError("card element not found");
  }

  const externalId = (el.attr("rec_id") ?? "").split("_")[1]?.trim();
  if (!externalId) {
    throw new ParserError("card has no rec_id");
  }

  const anchors = el.find("a.obn__item-title, a.obn__item_topsw_title");
  let title = "";
  let href: string | undefined;
  for (let index = 0; index < anchors.length && href === undefined; index += 1) {
    const anchor = anchors.eq(index);
    const candidateHref = anchor.attr("href");
    if (!candidateHref) {
      continue;
    }
    const candidateTitle = titleOf(anchor);
    if (!candidateTitle) {
      continue;
    }
    title = candidateTitle;
    href = candidateHref;
  }
  if (href === undefined) {
    throw new ParserError(`card ${externalId} has no title with a link`);
  }

  const description = el.find("div.obn__item-info-desc").first();
  const descriptionHtml = (description.html() ?? "").trim();

  const salaryText = textOf(el.find("li.obn__item-contacts-price").first());
  const salaryRaw = salaryText.replace(/^Зарплата:\s*/u, "").trim() || null;

  const contactName = textOf(el.find("li.obn__item-contacts-name").first()) || null;

  const companyAnchor = el.find("li.obn__item-contacts-company a").first();
  const company = textOf(companyAnchor).replace(/^Организация:\s*/u, "").trim() || null;
  const companyHref = companyAnchor.attr("href");

  const unpText = textOf(el.find("li.obn__item-contacts-unp").first()).replace(/\D/g, "");

  const city =
    textOf(el.find("div.obn__item_stdcity span, div.obn__item_vipcity span").first()) || null;

  const publishedRaw = textOf(el.find("div.obn__item-footer-date").first());
  if (!publishedRaw) {
    throw new ParserError(`card ${externalId} has no publication date`);
  }

  const contacts: ContactImage[] = [];

  const phoneWrappers = el.find("li.card-simple__phones div.null-phone");
  phoneWrappers.each((index) => {
    const wrapper = phoneWrappers.eq(index);
    const src = wrapper.find("img").first().attr("src");
    if (!src) {
      console.warn(`card ${externalId}: phone image without src skipped`);
      return;
    }
    contacts.push({
      kind: "phone",
      operator: operatorOf(wrapper),
      src,
      base64: base64Of(src),
    });
  });

  const emailImages = el.find("li.obn__item-contacts-email img");
  emailImages.each((index) => {
    const src = emailImages.eq(index).attr("src");
    if (!src) {
      console.warn(`card ${externalId}: email image without src skipped`);
      return;
    }
    contacts.push({ kind: "email", operator: null, src, base64: base64Of(src) });
  });

  return {
    externalId,
    url: resolveUrl(href, baseUrl, externalId),
    title,
    descriptionHtml,
    descriptionText: htmlToText(descriptionHtml),
    salaryRaw,
    contactName,
    company,
    companyUrl: companyHref ? new URL(companyHref, baseUrl).toString() : null,
    unp: unpText || null,
    city,
    publishedRaw,
    publishedAt: parsePublishedDate(publishedRaw, now).toISOString(),
    isVip: el.attr("data-vip") === "1",
    contacts,
  };
}

/**
 * Reads one list page: the total the site prints, the highest page number of
 * the pagination, and every vacancy card. Throws `ParserError` when the page
 * does not look like a listing at all, so a broken answer is never mistaken for
 * an empty section.
 */
export function parseListingPage(
  html: string,
  baseUrl: string,
  now: Date = new Date(),
): ListingPage {
  const $ = load(html);

  const cards: VacancyCard[] = [];
  $("div.page_listing_container div.obn__item").each((index, node) => {
    const selection = $(node);
    try {
      cards.push(parseCard(selection, baseUrl, now));
    } catch (error) {
      if (error instanceof ParserError) {
        const recId = selection.attr("rec_id") ?? "unknown";
        throw new ParserError(`card #${index + 1} (rec_id ${recId}): ${error.message}`);
      }
      throw error;
    }
  });

  // Checked before the counter: a captcha or a 500 page must report "not a
  // listing", not "counter not found".
  if (cards.length === 0) {
    throw new ParserError("no vacancy cards found");
  }

  const totalDigits = $("span.page_listing_counter").first().text().replace(/\D/g, "");
  const totalCount = Number.parseInt(totalDigits, 10);
  if (!Number.isFinite(totalCount)) {
    throw new ParserError("listing counter not found");
  }

  // Prev/next links also carry data-page, so the last page is the maximum over
  // the numbered items, not the last element in document order.
  let lastPage = 1;
  $("a.std__pagination_item[data-page]").each((_, node) => {
    const value = Number.parseInt($(node).attr("data-page") ?? "", 10);
    if (Number.isFinite(value) && value > lastPage) {
      lastPage = value;
    }
  });

  return { totalCount, lastPage, cards };
}
