/**
 * One contact image of a vacancy card. The site draws phone numbers and e-mail
 * addresses as PNG pictures, so the bytes travel with the record.
 */
export interface ContactImage {
  kind: "phone" | "email";
  /** Mobile operator class the site puts on the wrapper, e.g. "velcom"; null when absent. */
  operator: string | null;
  /** Raw `src` attribute, e.g. "data: image/png;base64,iVBOR...". */
  src: string;
  /** Payload after "base64,", ready for decoding; null when `src` is not a data URI. */
  base64: string | null;
}

/** One vacancy as it appears in a list page card. */
export interface VacancyCard {
  /** The site's listing number: `rec_id` after "15_". Stable key for de-duplication. */
  externalId: string;
  /** Absolute link to the vacancy page on bobr.by. */
  url: string;
  title: string;
  descriptionHtml: string;
  descriptionText: string;
  /** Free text of the salary line without the "Зарплата:" label; null when absent. */
  salaryRaw: string | null;
  contactName: string | null;
  company: string | null;
  companyUrl: string | null;
  unp: string | null;
  city: string | null;
  /** The date exactly as printed, e.g. "9 декабря 15:26" — no year in the source. */
  publishedRaw: string;
  /** `publishedRaw` with the inferred year, ISO 8601. */
  publishedAt: string;
  isVip: boolean;
  contacts: ContactImage[];
}

/** Everything one list page carries. */
export interface ListingPage {
  /** Total vacancy count the site prints on the page. */
  totalCount: number;
  /** Highest page number of the pagination block. */
  lastPage: number;
  cards: VacancyCard[];
}
