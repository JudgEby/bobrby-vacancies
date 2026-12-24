import type { ContactKind } from "./ocr-validate";
import type { TagFilterState } from "./tag-filter";

/** One recognised or still-unread contact image of a vacancy. */
export interface VacancyContactRow {
  id: number;
  kind: ContactKind;
  position: number;
  operator: string | null;
  imageHash: string;
  value: string | null;
  valueRaw: string | null;
  valid: boolean;
}

export interface UpsertResult {
  id: number;
  /** The listing was not in the database before this call. */
  inserted: boolean;
  /** The listing was there and a field a sync owns has changed. */
  contentUpdated: boolean;
}

/** Counts of one batch write: new listings and listings already in the base. */
export interface UpsertManyResult {
  inserted: number;
  updated: number;
}

/** One mark per vacancy; `none` is the absence of a mark. */
export type VacancyStatus = "none" | "favorite" | "responded" | "hidden";

/** What a state command needs to know about one vacancy. */
export interface VacancyFacts {
  title: string;
  company: string | null;
  unp: string | null;
  status: VacancyStatus;
}

/** One tag as a chip shows it: the word and the palette key, no count. */
export interface TagRef {
  id: number;
  name: string;
  color: string;
}

/** A tag with the number of vacancies carrying it. */
export interface TagSummary extends TagRef {
  count: number;
}

/** What a deletion must remember to put the tag back: the word, the colour and the cards. */
export interface TagSnapshot {
  id: number;
  name: string;
  color: string;
  vacancyIds: number[];
}

/** The tabs of the list screen (design §11.1). */
export type VacancyTab =
  | "unmarked"
  | "all"
  | "new"
  | "favorite"
  | "responded"
  | "archived"
  | "hidden";

export interface VacancySummary {
  id: number;
  externalId: string;
  url: string;
  title: string;
  company: string | null;
  salaryRaw: string | null;
  publishedAt: string;
  publishedRaw: string;
  city: string | null;
  /** Who to ask for, as printed on the card. */
  contactName: string | null;
  /** Plain-text description, clamped on the card and shown whole on the detail page. */
  descriptionText: string;
  isVip: boolean;
  /** First seen within the last three days: drives the «новое» badge. */
  isNew: boolean;
  status: VacancyStatus;
  note: string | null;
  removedAt: string | null;
  /** The employer's UNP, the key `employer_hidden` uses; null when the site printed none. */
  unp: string | null;
  /** Hidden because the employer was hidden, not the vacancy itself. */
  hiddenByEmployer: boolean;
  /** That employer's live listings visible in «Все»; 0 for a vacancy without a UNP. */
  employerListings: number;
  contacts: VacancyContactRow[];
  /** The owner's own tags, alphabetical; empty when the card carries none. */
  tags: TagRef[];
}

export interface VacancyDetail extends VacancySummary {
  descriptionHtml: string;
  companyUrl: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

/**
 * A slice of one tab: the endless scroll asks for one page after another, and
 * the first render asks for a deeper slice than the first page on a reload.
 * Without `limit` every row is returned. `search` narrows the tab to the rows
 * whose title, company, contact name or description contain the word.
 */
export interface ListWindow {
  limit?: number;
  offset?: number;
  search?: string | null;
  /** The tags the list is narrowed to; nothing selected means the whole tab. */
  filter?: TagFilterState;
}
