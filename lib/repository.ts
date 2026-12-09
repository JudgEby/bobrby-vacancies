import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

import type { ContactImage, VacancyCard } from "./types";

/** One recognised or still-unread contact image of a vacancy. */
export interface VacancyContactRow {
  id: number;
  kind: "phone" | "email";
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

/** One mark per vacancy; `none` is the absence of a mark. */
export type VacancyStatus = "none" | "favorite" | "responded" | "hidden";

/** Owner data for that vacancy cannot be written because the row is absent. */
export class UnknownVacancyError extends Error {
  constructor(public readonly vacancyId: number) {
    super(`no vacancy with id ${vacancyId}`);
    this.name = "UnknownVacancyError";
  }
}

/**
 * The fields a sync owns, in a fixed order. Owner data (status, note) is not in
 * the hash: it lives in another table and must never look like a content change.
 */
export function contentHashOf(card: VacancyCard): string {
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
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

/** sha256 of the PNG bytes, which is also the `ocr_cache` key. */
export function imageHashOf(contact: ContactImage): string {
  const bytes =
    contact.base64 === null
      ? Buffer.from(contact.src, "utf8")
      : Buffer.from(contact.base64, "base64");
  return createHash("sha256").update(bytes).digest("hex");
}

interface ExistingVacancy {
  id: number;
  content_hash: string;
}

/**
 * Writes one card: inserts it the first time, updates the columns the site
 * owns afterwards. Never touches `first_seen_at`, owner marks, or anything in
 * `vacancy_state`; a listing that comes back clears its `removed_at`.
 *
 * Contacts are rewritten from the card: OCR refills them later and the card
 * order is the only source of `position`.
 */
export function upsertVacancy(
  db: Database.Database,
  card: VacancyCard,
  now: Date = new Date(),
): UpsertResult {
  const nowIso = now.toISOString();
  const run = db.transaction((): UpsertResult => {
    const hash = contentHashOf(card);
    const existing = db
      .prepare("SELECT id, content_hash FROM vacancies WHERE external_id = ?")
      .get(card.externalId) as ExistingVacancy | undefined;

    let id: number;
    let inserted = false;
    let contentUpdated = false;

    if (existing === undefined) {
      const info = db
        .prepare(
          `INSERT INTO vacancies (
             external_id, url, title, description_html, description_text,
             salary_raw, contact_name, company, company_url, unp, city,
             published_raw, published_at, is_vip,
             first_seen_at, last_seen_at, removed_at, content_hash
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        )
        .run(
          card.externalId,
          card.url,
          card.title,
          card.descriptionHtml,
          card.descriptionText,
          card.salaryRaw,
          card.contactName,
          card.company,
          card.companyUrl,
          card.unp,
          card.city,
          card.publishedRaw,
          card.publishedAt,
          card.isVip ? 1 : 0,
          nowIso,
          nowIso,
          hash,
        );
      id = Number(info.lastInsertRowid);
      inserted = true;
    } else {
      id = existing.id;
      contentUpdated = existing.content_hash !== hash;
      db.prepare(
        `UPDATE vacancies SET
           url = ?, title = ?, description_html = ?, description_text = ?,
           salary_raw = ?, contact_name = ?, company = ?, company_url = ?,
           unp = ?, city = ?, published_raw = ?, published_at = ?, is_vip = ?,
           last_seen_at = ?, removed_at = NULL, content_hash = ?
         WHERE id = ?`,
      ).run(
        card.url,
        card.title,
        card.descriptionHtml,
        card.descriptionText,
        card.salaryRaw,
        card.contactName,
        card.company,
        card.companyUrl,
        card.unp,
        card.city,
        card.publishedRaw,
        card.publishedAt,
        card.isVip ? 1 : 0,
        nowIso,
        hash,
        id,
      );
    }

    db.prepare("DELETE FROM vacancy_contacts WHERE vacancy_id = ?").run(id);
    const insertContact = db.prepare(
      `INSERT OR IGNORE INTO vacancy_contacts
         (vacancy_id, kind, position, operator, image_hash, value, value_raw, valid)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, 0)`,
    );
    card.contacts.forEach((contact, position) => {
      insertContact.run(id, contact.kind, position, contact.operator, imageHashOf(contact));
    });

    return { id, inserted, contentUpdated };
  });

  return run();
}

/**
 * Writes the owner's mark and/or note. Only the fields present in `patch` are
 * touched, so setting a status never erases a note and the other way round.
 */
export function setVacancyState(
  db: Database.Database,
  vacancyId: number,
  patch: { status?: VacancyStatus; note?: string | null },
  now: Date = new Date(),
): void {
  const exists = db.prepare("SELECT 1 FROM vacancies WHERE id = ?").get(vacancyId);
  if (exists === undefined) throw new UnknownVacancyError(vacancyId);

  const current = db
    .prepare("SELECT status, note FROM vacancy_state WHERE vacancy_id = ?")
    .get(vacancyId) as { status: VacancyStatus; note: string | null } | undefined;

  const status = patch.status ?? current?.status ?? "none";
  const note = patch.note !== undefined ? patch.note : (current?.note ?? null);

  db.prepare(
    `INSERT INTO vacancy_state (vacancy_id, status, note, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(vacancy_id) DO UPDATE SET
       status = excluded.status,
       note = excluded.note,
       updated_at = excluded.updated_at`,
  ).run(vacancyId, status, note, now.toISOString());
}

/**
 * Hides every listing of one employer by its UNP. The vacancies themselves stay
 * untouched: the tab queries read `employer_hidden`, so nothing is lost when the
 * owner changes their mind.
 */
export function hideEmployer(
  db: Database.Database,
  unp: string,
  company: string | null = null,
  now: Date = new Date(),
): void {
  db.prepare(
    `INSERT INTO employer_hidden (unp, company, created_at) VALUES (?, ?, ?)
     ON CONFLICT(unp) DO UPDATE SET company = excluded.company`,
  ).run(unp, company, now.toISOString());
}
