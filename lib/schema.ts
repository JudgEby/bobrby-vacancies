import type Database from "better-sqlite3";

/**
 * The SQLite schema of `data/app.db`, applied on every open.
 *
 * The DDL is a string in this module rather than a sibling `.sql` file: the
 * Next.js server bundle is built once and a bundled module cannot reliably find
 * a file next to itself at run time. Every statement is idempotent, so a
 * database created by an older build keeps its tables and rows.
 *
 * Source of truth for the design: `docs/architecture/data-model.md`.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS vacancies (
  id                INTEGER PRIMARY KEY,
  external_id       TEXT NOT NULL UNIQUE,
  url               TEXT NOT NULL,
  title             TEXT NOT NULL,
  description_html  TEXT NOT NULL,
  description_text  TEXT NOT NULL,
  salary_raw        TEXT,
  contact_name      TEXT,
  company           TEXT,
  company_url       TEXT,
  unp               TEXT,
  city              TEXT,
  published_raw     TEXT NOT NULL,
  published_at      TEXT NOT NULL,
  is_vip            INTEGER NOT NULL DEFAULT 0,
  first_seen_at     TEXT NOT NULL,
  last_seen_at      TEXT NOT NULL,
  removed_at        TEXT,
  content_hash      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vacancy_contacts (
  id                INTEGER PRIMARY KEY,
  vacancy_id        INTEGER NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL,
  position          INTEGER NOT NULL DEFAULT 0,
  operator          TEXT,
  image_hash        TEXT NOT NULL,
  value             TEXT,
  value_raw         TEXT,
  valid             INTEGER NOT NULL DEFAULT 0,
  UNIQUE (vacancy_id, kind, image_hash)
);

CREATE TABLE IF NOT EXISTS vacancy_state (
  vacancy_id        INTEGER PRIMARY KEY REFERENCES vacancies(id) ON DELETE CASCADE,
  status            TEXT NOT NULL DEFAULT 'none',
  note              TEXT,
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contact_images (
  image_hash        TEXT PRIMARY KEY,
  bytes             BLOB NOT NULL,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employer_hidden (
  unp               TEXT PRIMARY KEY,
  company           TEXT,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT NOT NULL,
  name_key          TEXT NOT NULL UNIQUE,
  color             TEXT NOT NULL,
  created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vacancy_tags (
  vacancy_id        INTEGER NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
  tag_id            INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (vacancy_id, tag_id)
);

CREATE TABLE IF NOT EXISTS action_log (
  id                INTEGER PRIMARY KEY,
  created_at        TEXT NOT NULL,
  action            TEXT NOT NULL,
  vacancy_id        INTEGER REFERENCES vacancies(id) ON DELETE CASCADE,
  unp               TEXT,
  title             TEXT NOT NULL,
  company           TEXT,
  prev_status       TEXT,
  next_status       TEXT,
  batch             TEXT
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id                INTEGER PRIMARY KEY,
  pid               INTEGER,
  started_at        TEXT NOT NULL,
  heartbeat_at      TEXT NOT NULL,
  finished_at       TEXT,
  status            TEXT NOT NULL,
  pages_total       INTEGER,
  pages_done        INTEGER NOT NULL DEFAULT 0,
  found             INTEGER NOT NULL DEFAULT 0,
  inserted          INTEGER NOT NULL DEFAULT 0,
  updated           INTEGER NOT NULL DEFAULT 0,
  archived          INTEGER NOT NULL DEFAULT 0,
  ocr_done          INTEGER NOT NULL DEFAULT 0,
  ocr_total         INTEGER NOT NULL DEFAULT 0,
  error             TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key               TEXT PRIMARY KEY,
  value             TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ocr_cache (
  image_hash        TEXT NOT NULL,
  engine            TEXT NOT NULL,
  kind              TEXT NOT NULL,
  text              TEXT NOT NULL,
  valid             INTEGER NOT NULL,
  attempts          INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (image_hash, engine)
);

CREATE INDEX IF NOT EXISTS idx_vac_published ON vacancies(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_vac_last_seen ON vacancies(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_vac_removed   ON vacancies(removed_at);
CREATE INDEX IF NOT EXISTS idx_contact_vac   ON vacancy_contacts(vacancy_id);
CREATE INDEX IF NOT EXISTS idx_contact_hash  ON vacancy_contacts(image_hash);
CREATE INDEX IF NOT EXISTS idx_vacancy_tags_tag ON vacancy_tags(tag_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_action_vacancy ON action_log(vacancy_id)
  WHERE vacancy_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_action_unp ON action_log(unp)
  WHERE unp IS NOT NULL;
`;

/**
 * Brings a database created by an older build up to the current schema. The
 * DDL above only creates what is missing, so a column added to a table that
 * already exists needs its own step. Every step here is idempotent.
 */
export function migrateSchema(db: Database.Database): void {
  const columns = db.prepare("PRAGMA table_info(action_log)").all() as { name: string }[];
  const has = (column: string): boolean => columns.some((entry) => entry.name === column);
  if (!has("batch")) {
    db.exec("ALTER TABLE action_log ADD COLUMN batch TEXT");
  }
  if (!has("tag_id")) {
    db.exec("ALTER TABLE action_log ADD COLUMN tag_id INTEGER");
  }
  if (!has("tag_json")) {
    db.exec("ALTER TABLE action_log ADD COLUMN tag_json TEXT");
  }
  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_action_tag ON action_log(tag_id)
       WHERE tag_id IS NOT NULL`,
  );
}
