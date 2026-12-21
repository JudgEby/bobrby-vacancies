import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

import type { ContactImage, VacancyCard } from "./types";
import {
  contactBytes as coreContactBytes,
  contentHashInput,
  type PreparedContact,
  type PreparedVacancy,
} from "../core/domain/cards";
import { decodeTagAlias, encodeTagAlias } from "../core/domain/device-sync";
import {
  TagNameTakenError,
  TagNotFoundError,
  UnknownVacancyError,
} from "../core/domain/errors";
import type {
  ListWindow,
  TagRef,
  TagSnapshot,
  TagSummary,
  UpsertResult,
  VacancyContactRow,
  VacancyDetail,
  VacancyStatus,
  VacancySummary,
  VacancyTab,
} from "../core/domain/models";

export {
  TagNameTakenError,
  TagNotFoundError,
  UnknownVacancyError,
} from "../core/domain/errors";
export type {
  ListWindow,
  TagRef,
  TagSnapshot,
  TagSummary,
  UpsertResult,
  VacancyContactRow,
  VacancyDetail,
  VacancyStatus,
  VacancySummary,
  VacancyTab,
} from "../core/domain/models";
import { matchesQuery } from "./search";
import { EMPTY_TAG_FILTER, UNTAGGED_TAG_FILTER, isTagFilterActive, parseTagFilter, type TagFilterState } from "./tag-filter";
import { normaliseTagName, sortTags, tagNameKey } from "./tags";

/**
 * The fields a sync owns, in a fixed order. Owner data (status, note) is not in
 * the hash: it lives in another table and must never look like a content change.
 */
export function contentHashOf(card: VacancyCard): string {
  return createHash("sha256").update(contentHashInput(card)).digest("hex");
}

/** The PNG bytes behind a contact image; `base64` is null for a plain URL. */
export function contactBytes(contact: ContactImage): Buffer {
  return Buffer.from(coreContactBytes(contact));
}

/** sha256 of the PNG bytes, which is also the `ocr_cache` key. */
export function imageHashOf(contact: ContactImage): string {
  return createHash("sha256").update(contactBytes(contact)).digest("hex");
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
  return writePreparedVacancy(db, prepareCardSynchronously(card), now);
}

/** The desktop sync path's synchronous card preparation, matching `core/domain/cards.ts`. */
function prepareCardSynchronously(card: VacancyCard): PreparedVacancy {
  const contacts: PreparedContact[] = [];
  const seen = new Set<string>();
  card.contacts.forEach((contact, position) => {
    const bytes = coreContactBytes(contact);
    const imageHash = createHash("sha256").update(bytes).digest("hex");
    const key = `${contact.kind}\u0000${imageHash}`;
    if (seen.has(key)) return;
    seen.add(key);
    contacts.push({
      kind: contact.kind,
      position,
      operator: contact.operator,
      imageHash,
      bytes,
      hasImage: contact.base64 !== null,
    });
  });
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
    contentHash: contentHashOf(card),
    contacts,
  };
}

/**
 * Writes one prepared card: inserts it the first time, updates the columns the
 * site owns afterwards. Never touches `first_seen_at`, owner marks, or anything
 * in `vacancy_state`; a listing that comes back clears its `removed_at`.
 *
 * Contacts are rewritten from the card: OCR refills them later and the card
 * order is the only source of `position`.
 */
export function writePreparedVacancy(
  db: Database.Database,
  prepared: PreparedVacancy,
  now: Date = new Date(),
): UpsertResult {
  const nowIso = now.toISOString();
  const run = db.transaction((): UpsertResult => {
    const hash = prepared.contentHash;
    const existing = db
      .prepare("SELECT id, content_hash FROM vacancies WHERE external_id = ?")
      .get(prepared.externalId) as ExistingVacancy | undefined;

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
          prepared.externalId,
          prepared.url,
          prepared.title,
          prepared.descriptionHtml,
          prepared.descriptionText,
          prepared.salaryRaw,
          prepared.contactName,
          prepared.company,
          prepared.companyUrl,
          prepared.unp,
          prepared.city,
          prepared.publishedRaw,
          prepared.publishedAt,
          prepared.isVip ? 1 : 0,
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
        prepared.url,
        prepared.title,
        prepared.descriptionHtml,
        prepared.descriptionText,
        prepared.salaryRaw,
        prepared.contactName,
        prepared.company,
        prepared.companyUrl,
        prepared.unp,
        prepared.city,
        prepared.publishedRaw,
        prepared.publishedAt,
        prepared.isVip ? 1 : 0,
        nowIso,
        hash,
        id,
      );
    }

    // Contacts are rewritten from the card, but the text a previous OCR pass
    // recognised is carried over: a re-crawl must not wipe it, and `--no-ocr`
    // must not lose it either.
    const remembered = new Map(
      (
        db
          .prepare("SELECT kind, image_hash, value, value_raw, valid FROM vacancy_contacts WHERE vacancy_id = ?")
          .all(id) as Array<{
          kind: string;
          image_hash: string;
          value: string | null;
          value_raw: string | null;
          valid: number;
        }>
      ).map((row) => [`${row.kind}\u0000${row.image_hash}`, row]),
    );
    db.prepare("DELETE FROM vacancy_contacts WHERE vacancy_id = ?").run(id);
    const insertContact = db.prepare(
      `INSERT INTO vacancy_contacts
         (vacancy_id, kind, position, operator, image_hash, value, value_raw, valid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    // One row per image, not per slot: `prepared.contacts` is already deduped.
    // The PNG itself, not only its hash: the detail page shows the picture next
    // to the recognised text, so a wrong digit can be checked by eye. One row
    // per image survives every re-crawl and every `--no-ocr` run.
    const insertImage = db.prepare(
      "INSERT OR IGNORE INTO contact_images (image_hash, bytes, created_at) VALUES (?, ?, ?)",
    );
    for (const contact of prepared.contacts) {
      if (contact.hasImage) {
        insertImage.run(contact.imageHash, Buffer.from(contact.bytes), nowIso);
      }
      const key = `${contact.kind}\u0000${contact.imageHash}`;
      const previous = remembered.get(key);
      insertContact.run(
        id,
        contact.kind,
        contact.position,
        contact.operator,
        contact.imageHash,
        previous?.value ?? null,
        previous?.value_raw ?? null,
        previous?.valid ?? 0,
      );
    }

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
/** Records that an entity was deleted at `deletedAt`, so the other device deletes its copy. */
function writeTombstone(
  db: Database.Database,
  entity: "employer" | "tag" | "vacancy-tag" | "tag-alias" | "tag-alias-break",
  key: string,
  deletedAt: string,
): void {
  db.prepare(
    `INSERT INTO sync_tombstones (entity, key, deleted_at) VALUES (?, ?, ?)
     ON CONFLICT(entity, key) DO UPDATE SET deleted_at = excluded.deleted_at
     WHERE excluded.deleted_at > sync_tombstones.deleted_at`,
  ).run(entity, key, deletedAt);
}

function clearTombstone(
  db: Database.Database,
  entity: "employer" | "tag" | "vacancy-tag",
  key: string,
): void {
  db.prepare("DELETE FROM sync_tombstones WHERE entity = ? AND key = ?").run(entity, key);
}

/**
 * A new tag instance takes over an old name: every rename pair touching that
 * name stops being in force, so deletions of the renamed tag never reach it.
 */
function breakTagAliases(db: Database.Database, key: string, stamp: string): void {
  const rows = db.prepare("SELECT key FROM sync_tombstones WHERE entity = 'tag-alias'").all() as {
    key: string;
  }[];
  for (const row of rows) {
    const pair = decodeTagAlias(row.key);
    if (pair !== null && (pair.from === key || pair.to === key)) {
      writeTombstone(db, "tag-alias-break", row.key, stamp);
    }
  }
}

export function hideEmployer(
  db: Database.Database,
  unp: string,
  company: string | null = null,
  now: Date = new Date(),
): void {
  db.prepare(
    `INSERT INTO employer_hidden (unp, company, created_at) VALUES (?, ?, ?)
     ON CONFLICT(unp) DO UPDATE SET company = excluded.company, created_at = excluded.created_at`,
  ).run(unp, company, now.toISOString());
  clearTombstone(db, "employer", unp);
}

/** Deletes the employer's hide mark, so every listing shows again. Returns rows removed. */
export function unhideEmployer(
  db: Database.Database,
  unp: string,
  now: Date = new Date(),
): number {
  const info = db.prepare("DELETE FROM employer_hidden WHERE unp = ?").run(unp);
  if (info.changes > 0) writeTombstone(db, "employer", unp, now.toISOString());
  return info.changes;
}

interface TagDbRow {
  id: number;
  name: string;
  color: string;
}

interface TagSummaryDbRow extends TagDbRow {
  count: number;
}

function toTagRef(row: TagDbRow): TagRef {
  return { id: row.id, name: row.name, color: row.color };
}

/** Whether a write lost the race for a unique key — the only one is `tags.name_key`. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}

/** The whole dictionary with its vacancy counts, alphabetical. */
export function listTags(db: Database.Database): TagSummary[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.color, COUNT(vt.vacancy_id) AS count
       FROM tags t
       LEFT JOIN vacancy_tags vt ON vt.tag_id = t.id
       GROUP BY t.id`,
    )
    .all() as TagSummaryDbRow[];
  return sortTags(rows.map((row) => ({ ...toTagRef(row), count: row.count })));
}

/** A new tag. An empty name is a programming error; a duplicate is a refusal. */
export function createTag(
  db: Database.Database,
  name: string,
  color: string,
  now: Date = new Date(),
): TagRef {
  const normalised = normaliseTagName(name);
  if (normalised === "") throw new RangeError("tag name must not be empty");
  try {
    const stamp = now.toISOString();
    const info = db
      .prepare(
        "INSERT INTO tags (name, name_key, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(normalised, tagNameKey(normalised), color, stamp, stamp);
    clearTombstone(db, "tag", tagNameKey(normalised));
    breakTagAliases(db, tagNameKey(normalised), stamp);
    return { id: Number(info.lastInsertRowid), name: normalised, color };
  } catch (error) {
    if (isUniqueViolation(error)) throw new TagNameTakenError(normalised);
    throw error;
  }
}

/**
 * Renames and recolours one tag; its own case change is not a duplicate. A
 * rename changes `name_key`, so the old key gets a tombstone: the other device
 * sees a deletion of the old name and an arrival of the new one.
 */
export function updateTag(
  db: Database.Database,
  id: number,
  name: string,
  color: string,
  now: Date = new Date(),
): TagRef {
  const existing = db.prepare("SELECT id, name_key FROM tags WHERE id = ?").get(id) as
    | { id: number; name_key: string }
    | undefined;
  if (existing === undefined) throw new TagNotFoundError(id);
  const normalised = normaliseTagName(name);
  if (normalised === "") throw new RangeError("tag name must not be empty");
  const nextKey = tagNameKey(normalised);
  const stamp = now.toISOString();
  try {
    db.transaction((): void => {
      db.prepare(
        "UPDATE tags SET name = ?, name_key = ?, color = ?, updated_at = ? WHERE id = ?",
      ).run(normalised, nextKey, color, stamp, id);
      if (nextKey !== existing.name_key) {
        breakTagAliases(db, nextKey, stamp);
        writeTombstone(db, "tag", existing.name_key, stamp);
        writeTombstone(db, "tag-alias", encodeTagAlias(existing.name_key, nextKey), stamp);
      }
      clearTombstone(db, "tag", nextKey);
    })();
  } catch (error) {
    if (isUniqueViolation(error)) throw new TagNameTakenError(normalised);
    throw error;
  }
  return { id, name: normalised, color };
}

/**
 * Puts a deleted tag back exactly as it was. The id is restored explicitly, so
 * the chip that remembers it and the links this call recreates agree; a vacancy
 * the crawl has since removed is skipped rather than resurrected.
 */
export function restoreTag(
  db: Database.Database,
  snapshot: TagSnapshot,
  now: Date = new Date(),
): TagRef {
  const stamp = now.toISOString();
  const run = db.transaction((): TagRef => {
    const key = tagNameKey(snapshot.name);
    try {
      db.prepare(
        "INSERT INTO tags (id, name, name_key, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(snapshot.id, snapshot.name, key, snapshot.color, stamp, stamp);
    } catch (error) {
      if (isUniqueViolation(error)) throw new TagNameTakenError(snapshot.name);
      throw error;
    }
    clearTombstone(db, "tag", key);
    for (const vacancyId of snapshot.vacancyIds) {
      const exists = db.prepare("SELECT 1 FROM vacancies WHERE id = ?").get(vacancyId);
      if (exists === undefined) continue;
      db.prepare(
        "INSERT OR IGNORE INTO vacancy_tags (vacancy_id, tag_id, created_at) VALUES (?, ?, ?)",
      ).run(vacancyId, snapshot.id, stamp);
      clearVacancyTagTombstone(db, vacancyId, key);
    }
    return { id: snapshot.id, name: snapshot.name, color: snapshot.color };
  });
  return run();
}

function clearVacancyTagTombstone(db: Database.Database, vacancyId: number, nameKey: string): void {
  const row = db.prepare("SELECT external_id FROM vacancies WHERE id = ?").get(vacancyId) as
    | { external_id: string }
    | undefined;
  if (row === undefined) return;
  clearTombstone(db, "vacancy-tag", `${row.external_id}:${nameKey}`);
}

/** Removes one tag; every link to it goes with it. Returns what was removed. */
export function deleteTag(db: Database.Database, id: number, now: Date = new Date()): TagRef {
  const existing = db.prepare("SELECT id, name, name_key, color FROM tags WHERE id = ?").get(id) as
    | (TagDbRow & { name_key: string })
    | undefined;
  if (existing === undefined) throw new TagNotFoundError(id);
  db.transaction((): void => {
    db.prepare("DELETE FROM tags WHERE id = ?").run(id);
    writeTombstone(db, "tag", existing.name_key, now.toISOString());
  })();
  return toTagRef(existing);
}

/** Attaches one tag to one vacancy, or takes it off; a repeat changes nothing. */
export function setVacancyTag(
  db: Database.Database,
  vacancyId: number,
  tagId: number,
  attached: boolean,
  now: Date = new Date(),
): void {
  const run = db.transaction((): void => {
    const stamp = now.toISOString();
    const vacancy = db.prepare("SELECT external_id FROM vacancies WHERE id = ?").get(vacancyId) as
      | { external_id: string }
      | undefined;
    const tag = db.prepare("SELECT name_key FROM tags WHERE id = ?").get(tagId) as
      | { name_key: string }
      | undefined;
    const key = vacancy && tag ? `${vacancy.external_id}:${tag.name_key}` : null;
    if (attached) {
      db.prepare(
        "INSERT OR IGNORE INTO vacancy_tags (vacancy_id, tag_id, created_at) VALUES (?, ?, ?)",
      ).run(vacancyId, tagId, stamp);
      if (key !== null) clearTombstone(db, "vacancy-tag", key);
    } else {
      db.prepare("DELETE FROM vacancy_tags WHERE vacancy_id = ? AND tag_id = ?").run(
        vacancyId,
        tagId,
      );
      if (key !== null) writeTombstone(db, "vacancy-tag", key, stamp);
    }
  });
  run();
}

/** Every card's tags in one query, alphabetical inside each list. */
export function tagsForVacancies(
  db: Database.Database,
  vacancyIds: number[],
): Map<number, TagRef[]> {
  const grouped = new Map<number, TagRef[]>();
  if (vacancyIds.length === 0) return grouped;
  const placeholders = vacancyIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT vt.vacancy_id, t.id, t.name, t.color
       FROM vacancy_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.vacancy_id IN (${placeholders})`,
    )
    .all(...vacancyIds) as (TagDbRow & { vacancy_id: number })[];
  for (const row of rows) {
    const list = grouped.get(row.vacancy_id) ?? [];
    list.push(toTagRef(row));
    grouped.set(row.vacancy_id, list);
  }
  for (const [id, list] of grouped) grouped.set(id, sortTags(list));
  return grouped;
}

/**
 * The filter an address asks for, with the ids the dictionary no longer holds
 * dropped: a deleted tag in an old link widens the list instead of emptying it.
 */
export function resolveTagFilter(
  db: Database.Database,
  rawTags: string | string[] | undefined,
  rawMode: string | string[] | undefined,
): TagFilterState {
  const parsed = parseTagFilter(rawTags, rawMode);
  if (parsed.mode === "untagged") return UNTAGGED_TAG_FILTER;
  if (parsed.ids.length === 0) return EMPTY_TAG_FILTER;
  const known = new Set(
    (db.prepare("SELECT id FROM tags").all() as { id: number }[]).map((row) => row.id),
  );
  const ids = parsed.ids.filter((id) => known.has(id));
  return ids.length === 0 ? EMPTY_TAG_FILTER : { ids, mode: parsed.mode };
}

const NEW_WINDOW_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const HIDDEN_EMPLOYER = "(v.unp IS NULL OR v.unp NOT IN (SELECT unp FROM employer_hidden))";

/**
 * The `WHERE` of each tab. «Без метки», «Все» and «Новые» are the only tabs an
 * employer hide filters: a favourite stays reachable even when its employer is
 * hidden, which is what the design's tab table says.
 */
const TAB_PREDICATE: Record<VacancyTab, string> = {
  unmarked: `v.removed_at IS NULL AND COALESCE(s.status, 'none') = 'none' AND ${HIDDEN_EMPLOYER}`,
  all: `v.removed_at IS NULL AND COALESCE(s.status, 'none') <> 'hidden' AND ${HIDDEN_EMPLOYER}`,
  new: `v.removed_at IS NULL AND COALESCE(s.status, 'none') <> 'hidden' AND ${HIDDEN_EMPLOYER} AND v.first_seen_at >= ?`,
  favorite: `COALESCE(s.status, 'none') = 'favorite'`,
  responded: `COALESCE(s.status, 'none') = 'responded'`,
  archived: `v.removed_at IS NOT NULL AND COALESCE(s.status, 'none') <> 'hidden'`,
  hidden: `(COALESCE(s.status, 'none') = 'hidden' OR v.unp IN (SELECT unp FROM employer_hidden))`,
};

/**
 * The tags the open tab's statuses carry, with how many of its cards carry each:
 * the filter bar's own numbers. A tag no vacancy of the tab uses is absent, so an
 * empty answer means «no bar», not a row of zeroes. Counts ignore the search word
 * and the tag selection on purpose — the bar must not flicker as the owner
 * presses.
 */
export function countTagsInTab(
  db: Database.Database,
  tab: VacancyTab,
  now: Date = new Date(),
): TagSummary[] {
  const params: unknown[] = [];
  if (tab === "new") params.push(new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString());
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.color, COUNT(*) AS count
       FROM vacancy_tags vt
       JOIN tags t ON t.id = vt.tag_id
       JOIN vacancies v ON v.id = vt.vacancy_id
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${TAB_PREDICATE[tab]}
       GROUP BY t.id`,
    )
    .all(...params) as TagSummaryDbRow[];
  return sortTags(rows.map((row) => ({ ...toTagRef(row), count: row.count })));
}

/**
 * How many of the open tab's vacancies carry no tag at all: the number on the
 * «без тэгов» chip. It reads the tab's own predicate and ignores the search
 * word, like the tag counts beside it.
 */
export function countUntaggedInTab(
  db: Database.Database,
  tab: VacancyTab,
  now: Date = new Date(),
): number {
  const params: unknown[] = [];
  if (tab === "new") params.push(new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString());
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${TAB_PREDICATE[tab]}
         AND NOT EXISTS (SELECT 1 FROM vacancy_tags WHERE vacancy_id = v.id)`,
    )
    .get(...params) as { count: number };
  return row.count;
}

const SUMMARY_COLUMNS = `
  v.id, v.external_id, v.url, v.title,
  v.salary_raw, v.contact_name, v.company, v.company_url, v.unp, v.city,
  v.description_text,
  v.published_raw, v.published_at, v.is_vip, v.first_seen_at, v.last_seen_at,
  v.removed_at, COALESCE(s.status, 'none') AS status, s.note
`;

/** The detail page is the only place that needs the description markup. */
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, v.description_html`;

interface VacancyDbRow {
  id: number;
  external_id: string;
  url: string;
  title: string;
  salary_raw: string | null;
  contact_name: string | null;
  company: string | null;
  company_url: string | null;
  unp: string | null;
  city: string | null;
  description_text: string;
  published_raw: string;
  published_at: string;
  is_vip: number;
  first_seen_at: string;
  last_seen_at: string;
  removed_at: string | null;
  status: VacancyStatus;
  note: string | null;
}

interface VacancyDetailDbRow extends VacancyDbRow {
  description_html: string;
}

interface ContactDbRow {
  id: number;
  vacancy_id: number;
  kind: "phone" | "email";
  position: number;
  operator: string | null;
  image_hash: string;
  value: string | null;
  value_raw: string | null;
  valid: number;
}

function contactsByVacancy(
  db: Database.Database,
  vacancyIds: number[],
): Map<number, VacancyContactRow[]> {
  const grouped = new Map<number, VacancyContactRow[]>();
  if (vacancyIds.length === 0) return grouped;
  const placeholders = vacancyIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT id, vacancy_id, kind, position, operator, image_hash, value, value_raw, valid
       FROM vacancy_contacts
       WHERE vacancy_id IN (${placeholders})
       ORDER BY vacancy_id, position`,
    )
    .all(...vacancyIds) as ContactDbRow[];
  for (const row of rows) {
    const list = grouped.get(row.vacancy_id) ?? [];
    list.push({
      id: row.id,
      kind: row.kind,
      position: row.position,
      operator: row.operator,
      imageHash: row.image_hash,
      value: row.value,
      valueRaw: row.value_raw,
      valid: row.valid === 1,
    });
    grouped.set(row.vacancy_id, list);
  }
  return grouped;
}

/**
 * The PNG payloads of the given contact images, as base64 without the data-URI
 * prefix. A hash the database has never stored is simply absent from the map:
 * a contact recognised before this table existed still shows its text alone.
 */
export function readContactImages(
  db: Database.Database,
  imageHashes: string[],
): Map<string, string> {
  const images = new Map<string, string>();
  if (imageHashes.length === 0) return images;
  const placeholders = imageHashes.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT image_hash, bytes FROM contact_images WHERE image_hash IN (${placeholders})`,
    )
    .all(...imageHashes) as { image_hash: string; bytes: Buffer }[];
  for (const row of rows) images.set(row.image_hash, row.bytes.toString("base64"));
  return images;
}

/**
 * What the read model needs to know about employers: which UNPs are hidden, and
 * how many live listings each one still shows in «Все». Both are read once per
 * query instead of per row, because the same employer often owns several cards.
 */
interface EmployerFacts {
  hidden: Set<string>;
  listings: Map<string, number>;
}

const EMPTY_EMPLOYER_FACTS: EmployerFacts = {
  hidden: new Set(),
  listings: new Map(),
};

function employerFacts(db: Database.Database, unps: string[]): EmployerFacts {
  if (unps.length === 0) return EMPTY_EMPLOYER_FACTS;

  const hidden = new Set(
    (db.prepare("SELECT unp FROM employer_hidden").all() as { unp: string }[]).map(
      (row) => row.unp,
    ),
  );

  const placeholders = unps.map(() => "?").join(", ");
  const counts = db
    .prepare(
      `SELECT v.unp AS unp, COUNT(*) AS count
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE v.unp IN (${placeholders})
         AND v.removed_at IS NULL
         AND COALESCE(s.status, 'none') <> 'hidden'
         AND v.unp NOT IN (SELECT unp FROM employer_hidden)
       GROUP BY v.unp`,
    )
    .all(...unps) as { unp: string; count: number }[];

  return {
    hidden,
    listings: new Map(counts.map((row) => [row.unp, row.count])),
  };
}

/** The distinct UNPs of a page of rows, in the shape `employerFacts` wants. */
function unpsOf(rows: VacancyDbRow[]): string[] {
  return [...new Set(rows.map((row) => row.unp).filter((unp): unp is string => unp !== null))];
}

function toSummary(
  row: VacancyDbRow,
  contacts: VacancyContactRow[],
  newestFirstSeen: string,
  facts: EmployerFacts,
  tags: TagRef[],
): VacancySummary {
  return {
    id: row.id,
    externalId: row.external_id,
    url: row.url,
    title: row.title,
    company: row.company,
    salaryRaw: row.salary_raw,
    publishedAt: row.published_at,
    publishedRaw: row.published_raw,
    city: row.city,
    contactName: row.contact_name,
    descriptionText: row.description_text,
    isVip: row.is_vip === 1,
    isNew: row.first_seen_at >= newestFirstSeen,
    status: row.status,
    note: row.note,
    removedAt: row.removed_at,
    unp: row.unp,
    hiddenByEmployer: row.unp !== null && facts.hidden.has(row.unp),
    employerListings: row.unp === null ? 0 : (facts.listings.get(row.unp) ?? 0),
    contacts,
    tags,
  };
}

/**
 * The tag half of a tab's `WHERE`: a card carries every selected tag, any of
 * them, or none of them. Written as a subquery over `vacancy_tags` so the tab's
 * own predicate and the tag condition are answered by one statement — the
 * counters and the list therefore read the same rows.
 */
function tagClause(filter: TagFilterState): { sql: string; params: unknown[] } | null {
  if (!isTagFilterActive(filter)) return null;
  if (filter.mode === "untagged") {
    return {
      sql: "NOT EXISTS (SELECT 1 FROM vacancy_tags WHERE vacancy_id = v.id)",
      params: [],
    };
  }
  const marks = filter.ids.map(() => "?").join(", ");
  if (filter.mode === "none") {
    return {
      sql: `NOT EXISTS (SELECT 1 FROM vacancy_tags
                         WHERE vacancy_id = v.id AND tag_id IN (${marks}))`,
      params: [...filter.ids],
    };
  }
  if (filter.mode === "any") {
    return {
      sql: `v.id IN (SELECT vacancy_id FROM vacancy_tags WHERE tag_id IN (${marks}))`,
      params: [...filter.ids],
    };
  }
  return {
    sql: `v.id IN (SELECT vacancy_id FROM vacancy_tags WHERE tag_id IN (${marks})
                  GROUP BY vacancy_id HAVING COUNT(DISTINCT tag_id) = ?)`,
    params: [...filter.ids, filter.ids.length],
  };
}

/**
 * One tab's `WHERE` with its parameters in the order the statements below read
 * them: the «Новые» window first, then the tags.
 */
function tabWhere(
  tab: VacancyTab,
  now: Date,
  filter: TagFilterState = EMPTY_TAG_FILTER,
): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  let sql = TAB_PREDICATE[tab];
  if (tab === "new") params.push(new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString());
  const clause = tagClause(filter);
  if (clause !== null) {
    sql = `${sql} AND ${clause.sql}`;
    params.push(...clause.params);
  }
  return { sql, params };
}

/**
 * Whether one database row contains the search word. The row carries the site's
 * snake_case column names, so it is mapped to the matcher's own shape here.
 */
function rowMatches(row: VacancyDbRow, search: string): boolean {
  return matchesQuery(
    {
      title: row.title,
      company: row.company,
      contactName: row.contact_name,
      descriptionText: row.description_text,
    },
    search,
  );
}

/**
 * Every row of a tab, newest first, before contacts are attached. Only the
 * search path needs more than one window at a time: SQLite folds case for ASCII
 * only, so a Cyrillic search is filtered in code over the whole tab.
 */
function selectTabRows(
  db: Database.Database,
  tab: VacancyTab,
  now: Date,
  filter: TagFilterState = EMPTY_TAG_FILTER,
): VacancyDbRow[] {
  const where = tabWhere(tab, now, filter);
  return db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS}
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${where.sql}
       ORDER BY v.published_at DESC, v.id DESC`,
    )
    .all(...where.params) as VacancyDbRow[];
}

/**
 * One tab of the list screen: joined with the owner's mark, sorted newest
 * first, every contact image of every card attached. The list is small enough
 * that an offset is as cheap as a cursor key, and an offset always counts from
 * the tab's own first row, so a window never drifts between requests.
 *
 * Without a search the window is cut by SQL. With one, the tab's rows are
 * filtered in code first and sliced afterwards, so `offset` counts matching
 * rows and a page never carries a card outside the search.
 */
export function listVacancies(
  db: Database.Database,
  tab: VacancyTab,
  now: Date = new Date(),
  slice: ListWindow = {},
): VacancySummary[] {
  const search = slice.search?.trim() ?? "";
  const filter = slice.filter ?? EMPTY_TAG_FILTER;
  let rows: VacancyDbRow[];

  if (search === "") {
    const where = tabWhere(tab, now, filter);
    const params: unknown[] = [...where.params];
    if (slice.limit !== undefined) params.push(slice.limit, slice.offset ?? 0);
    const windowClause = slice.limit === undefined ? "" : " LIMIT ? OFFSET ?";

    rows = db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS}
         FROM vacancies v
         LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
         WHERE ${where.sql}
         ORDER BY v.published_at DESC, v.id DESC${windowClause}`,
      )
      .all(...params) as VacancyDbRow[];
  } else {
    const offset = slice.offset ?? 0;
    const matched = selectTabRows(db, tab, now, filter).filter((row) => rowMatches(row, search));
    rows =
      slice.limit === undefined
        ? matched.slice(offset)
        : matched.slice(offset, offset + slice.limit);
  }

  const ids = rows.map((row) => row.id);
  const contacts = contactsByVacancy(db, ids);
  const tags = tagsForVacancies(db, ids);
  const facts = employerFacts(db, unpsOf(rows));
  const newestFirstSeen = new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString();
  return rows.map((row) =>
    toSummary(
      row,
      contacts.get(row.id) ?? [],
      newestFirstSeen,
      facts,
      tags.get(row.id) ?? [],
    ),
  );
}

/**
 * How many rows a tab holds, by the same `WHERE` its list uses. The counters in
 * the header and the lists on the screen can therefore never disagree. With a
 * search it counts the rows the list would slice, so «Найдено N» matches the
 * endless scroll's total.
 */
export function countVacancies(
  db: Database.Database,
  tab: VacancyTab,
  now: Date = new Date(),
  search: string | null = null,
  filter: TagFilterState = EMPTY_TAG_FILTER,
): number {
  const trimmed = search?.trim() ?? "";
  if (trimmed !== "") {
    return selectTabRows(db, tab, now, filter).filter((row) => rowMatches(row, trimmed)).length;
  }

  const where = tabWhere(tab, now, filter);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE ${where.sql}`,
    )
    .get(...where.params) as { count: number };
  return row.count;
}

/** One vacancy with everything it carries, for the detail page and the marks. */
export function getVacancy(
  db: Database.Database,
  id: number,
  now: Date = new Date(),
): VacancyDetail | null {
  const row = db
    .prepare(
      `SELECT ${DETAIL_COLUMNS}
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE v.id = ?`,
    )
    .get(id) as VacancyDetailDbRow | undefined;
  if (row === undefined) return null;
  const contacts = contactsByVacancy(db, [row.id]).get(row.id) ?? [];
  const tags = tagsForVacancies(db, [row.id]).get(row.id) ?? [];
  return {
    ...toSummary(
      row,
      contacts,
      new Date(now.getTime() - NEW_WINDOW_DAYS * DAY_MS).toISOString(),
      employerFacts(db, unpsOf([row])),
      tags,
    ),
    descriptionHtml: row.description_html,
    companyUrl: row.company_url,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  };
}

/**
 * Marks as removed every vacancy not seen since the run started. Called only
 * after a crawl that read every page: a partial run archives nothing, so a
 * network hiccup never empties the list. Rows archived by an earlier run keep
 * their original date.
 */
export function archiveMissing(
  db: Database.Database,
  runStartedAt: Date,
  now: Date = new Date(),
): number {
  const info = db
    .prepare(
      `UPDATE vacancies SET removed_at = ?
       WHERE removed_at IS NULL AND last_seen_at < ?`,
    )
    .run(now.toISOString(), runStartedAt.toISOString());
  return info.changes;
}
