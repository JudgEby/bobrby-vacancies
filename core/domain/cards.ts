import type { ContactImage, VacancyCard } from "./types";
import type { ContactKind } from "./ocr-validate";

/** One image of a card with its content hash and decoded bytes. */
export interface PreparedContact {
  kind: ContactKind;
  /** Index in the card's original contact list: the source of `position`. */
  position: number;
  operator: string | null;
  imageHash: string;
  bytes: Uint8Array;
  /** True when the image came as data URI bytes and belongs in `contact_images`. */
  hasImage: boolean;
}

/** A card with every hash computed, ready to be written by any adapter. */
export interface PreparedVacancy {
  externalId: string;
  url: string;
  title: string;
  descriptionHtml: string;
  descriptionText: string;
  salaryRaw: string | null;
  contactName: string | null;
  company: string | null;
  companyUrl: string | null;
  unp: string | null;
  city: string | null;
  publishedRaw: string;
  publishedAt: string;
  isVip: boolean;
  contentHash: string;
  contacts: PreparedContact[];
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64(text: string): Uint8Array {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    if (char === "=") break;
    let value = BASE64_ALPHABET.indexOf(char);
    if (value < 0) {
      if (char === "-") value = 62;
      else if (char === "_") value = 63;
      else continue;
    }
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  return Uint8Array.from(bytes);
}

/** The PNG bytes behind a contact image; `base64` is null for a plain URL. */
export function contactBytes(contact: ContactImage): Uint8Array {
  return contact.base64 === null
    ? new TextEncoder().encode(contact.src)
    : decodeBase64(contact.base64);
}

/**
 * The fields a sync owns, in a fixed order. Owner data (status, note) is not in
 * the hash: it lives in another table and must never look like a content change.
 */
export function contentHashInput(card: VacancyCard): string {
  const parts = [
    card.title,
    card.descriptionHtml,
    card.descriptionText,
    card.salaryRaw ?? "",
    card.contactName ?? "",
    card.company ?? "",
    card.companyUrl ?? "",
    card.unp ?? "",
    card.city ?? "",
    card.publishedRaw,
    card.isVip ? "1" : "0",
  ];
  return parts.join("\u0000");
}

/**
 * Computes the card's content hash and dedupes its contact images by kind and
 * image hash, keeping the first occurrence's original position.
 */
export async function prepareVacancy(
  card: VacancyCard,
  sha256Hex: (input: string | Uint8Array) => Promise<string>,
): Promise<PreparedVacancy> {
  const contentHash = await sha256Hex(contentHashInput(card));
  const contacts: PreparedContact[] = [];
  const seen = new Set<string>();
  for (let position = 0; position < card.contacts.length; position += 1) {
    const contact = card.contacts[position];
    const bytes = contactBytes(contact);
    const imageHash = await sha256Hex(bytes);
    const key = `${contact.kind}\u0000${imageHash}`;
    if (seen.has(key)) continue;
    seen.add(key);
    contacts.push({
      kind: contact.kind,
      position,
      operator: contact.operator,
      imageHash,
      bytes,
      hasImage: contact.base64 !== null,
    });
  }
  return {
    externalId: card.externalId,
    url: card.url,
    title: card.title,
    descriptionHtml: card.descriptionHtml,
    descriptionText: card.descriptionText,
    salaryRaw: card.salaryRaw,
    contactName: card.contactName,
    company: card.company,
    companyUrl: card.companyUrl,
    unp: card.unp,
    city: card.city,
    publishedRaw: card.publishedRaw,
    publishedAt: card.publishedAt,
    isVip: card.isVip,
    contentHash,
    contacts,
  };
}
