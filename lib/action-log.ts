import type Database from "better-sqlite3";

import { pluralVacancies } from "./format";
import {
  hideEmployer,
  restoreTag,
  setVacancyState,
  unhideEmployer,
  UnknownVacancyError,
  type TagRef,
  type TagSnapshot,
  type VacancyStatus,
} from "./repository";

/**
 * How many actions the strip can hold. One chip per object means a long session
 * never piles up several entries for the same vacancy, so twenty cover a wide
 * stretch of work and keep the table small forever.
 */
export const ACTION_LOG_LIMIT = 20;

/** The statuses a vacancy may carry, for reading a batch back from JSON. */
const STATUSES: VacancyStatus[] = ["none", "favorite", "responded", "hidden"];

export type LoggedAction =
  | "status"
  | "hide-employer"
  | "unhide-employer"
  | "status-batch"
  | "tag-delete";

/** One change worth offering to undo. Notes are absent on purpose. */
export type NewAction =
  | { action: "status"; vacancyId: number; prev: VacancyStatus; next: VacancyStatus }
  | {
      /** A bulk mark: one chip for many cards, each with the status to put back. */
      action: "status-batch";
      status: VacancyStatus;
      entries: { vacancyId: number; prev: VacancyStatus }[];
    }
  | { action: "hide-employer"; unp: string; company: string | null }
  | { action: "unhide-employer"; unp: string; company: string | null }
  | {
      /** A deleted tag: its word, its colour and the cards it was attached to. */
      action: "tag-delete";
      tag: TagRef;
      vacancyIds: number[];
    };

/** A chip as the strip shows it: what happened, to what, and how to name it. */
export interface ActionChip {
  id: number;
  action: LoggedAction;
  title: string;
  company: string | null;
  prevStatus: VacancyStatus | null;
  nextStatus: VacancyStatus | null;
  createdAt: string;
}

/** An undo was asked for a chip the log no longer holds. */
export class UndoNotFoundError extends Error {
  constructor(id: number) {
    super(`no logged action ${id}`);
    this.name = "UndoNotFoundError";
  }
}

interface ChipDbRow {
  id: number;
  action: LoggedAction;
  vacancy_id: number | null;
  unp: string | null;
  title: string;
  company: string | null;
  prev_status: VacancyStatus | null;
  next_status: VacancyStatus | null;
  batch: string | null;
  tag_id: number | null;
  tag_json: string | null;
  created_at: string;
}

const CHIP_COLUMNS = `id, action, vacancy_id, unp, title, company, prev_status, next_status, batch, tag_id, tag_json, created_at`;

function toChip(row: ChipDbRow): ActionChip {
  return {
    id: row.id,
    action: row.action,
    title: row.title,
    company: row.company,
    prevStatus: row.prev_status,
    nextStatus: row.next_status,
    createdAt: row.created_at,
  };
}

/**
 * Writes one chip and trims the log. A chip replaces the previous one for the
 * same object — the same vacancy, or the same employer by UNP — so the strip
 * never offers to undo a state that has already been replaced.
 */
export function recordAction(
  db: Database.Database,
  entry: NewAction,
  now: Date = new Date(),
): void {
  const run = db.transaction((): void => {
    const created = now.toISOString();

    if (entry.action === "status") {
      const vacancy = db
        .prepare("SELECT title, company FROM vacancies WHERE id = ?")
        .get(entry.vacancyId) as { title: string; company: string | null } | undefined;
      if (vacancy === undefined) throw new UnknownVacancyError(entry.vacancyId);

      db.prepare("DELETE FROM action_log WHERE vacancy_id = ?").run(entry.vacancyId);
      db.prepare(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status)
         VALUES (?, 'status', ?, NULL, ?, ?, ?, ?)`,
      ).run(created, entry.vacancyId, vacancy.title, vacancy.company, entry.prev, entry.next);
    } else if (entry.action === "status-batch") {
      // One chip for the whole batch. The single chips of these vacancies are
      // dropped: their old state was replaced by the batch, so undoing one of
      // them later would quietly undo the batch's work.
      const ids = entry.entries.map((item) => item.vacancyId);
      if (ids.length > 0) {
        const marks = ids.map(() => "?").join(", ");
        db.prepare(`DELETE FROM action_log WHERE vacancy_id IN (${marks})`).run(...ids);
      }
      db.prepare(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status, batch)
         VALUES (?, 'status-batch', NULL, NULL, ?, NULL, NULL, ?, ?)`,
      ).run(
        created,
        pluralVacancies(entry.entries.length),
        entry.status,
        JSON.stringify(entry.entries.map((item) => [item.vacancyId, item.prev])),
      );
    } else if (entry.action === "tag-delete") {
      // A deleted tag is keyed by its own id, and the chip carries everything the
      // undo needs: the word, the colour and the cards it was attached to.
      db.prepare("DELETE FROM action_log WHERE tag_id = ?").run(entry.tag.id);
      db.prepare(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status, batch, tag_id, tag_json)
         VALUES (?, 'tag-delete', NULL, NULL, ?, NULL, NULL, NULL, NULL, ?, ?)`,
      ).run(
        created,
        entry.tag.name,
        entry.tag.id,
        JSON.stringify({ ...entry.tag, vacancyIds: entry.vacancyIds }),
      );
    } else {
      // An employer action is keyed by its UNP: hiding it from one card hides
      // every card of that employer, so one chip must undo all of them.
      db.prepare("DELETE FROM action_log WHERE unp = ?").run(entry.unp);
      db.prepare(
        `INSERT INTO action_log (created_at, action, vacancy_id, unp, title, company, prev_status, next_status)
         VALUES (?, ?, NULL, ?, ?, ?, NULL, NULL)`,
      ).run(created, entry.action, entry.unp, entry.company ?? "", entry.company);
    }

    db.prepare(
      `DELETE FROM action_log WHERE id NOT IN (
         SELECT id FROM action_log ORDER BY created_at DESC, id DESC LIMIT ${ACTION_LOG_LIMIT}
       )`,
    ).run();
  });

  run();
}

/** The newest chips, at most `ACTION_LOG_LIMIT` of them, newest first. */
export function readRecentActions(db: Database.Database, limit = ACTION_LOG_LIMIT): ActionChip[] {
  const rows = db
    .prepare(
      `SELECT ${CHIP_COLUMNS}
       FROM action_log
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
    )
    .all(Math.min(Math.max(limit, 0), ACTION_LOG_LIMIT)) as ChipDbRow[];
  return rows.map(toChip);
}

/**
 * The pairs a batch chip remembers: the vacancy and the status to put back.
 * Anything that is not such a list — an older chip before the column existed —
 * reads as an empty batch rather than a crash.
 */
function parseBatch(text: string | null): [number, VacancyStatus][] {
  if (text === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const entries: [number, VacancyStatus][] = [];
  for (const item of parsed) {
    if (!Array.isArray(item) || item.length !== 2) continue;
    const [id, status] = item as [unknown, unknown];
    if (typeof id !== "number" || !Number.isInteger(id)) continue;
    if (typeof status !== "string" || !STATUSES.includes(status as VacancyStatus)) continue;
    entries.push([id, status as VacancyStatus]);
  }
  return entries;
}

/**
 * What a `tag-delete` chip remembers. A chip without a readable payload cannot
 * be applied, so it is reported as missing rather than half-restored.
 */
function parseTagSnapshot(text: string | null): TagSnapshot | null {
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.id !== "number" || !Number.isInteger(record.id)) return null;
  if (typeof record.name !== "string" || typeof record.color !== "string") return null;
  const ids = Array.isArray(record.vacancyIds) ? record.vacancyIds : [];
  return {
    id: record.id,
    name: record.name,
    color: record.color,
    vacancyIds: ids.filter((item): item is number => typeof item === "number" && Number.isInteger(item)),
  };
}

/**
 * Reverses one chip: a status press puts the status it replaced back, a hide is
 * lifted, a restore re-hides. A batch chip puts every card back, but only while
 * the card still carries the status the batch wrote — a later mark on that card
 * is the owner's newer word and stays. The chip is dropped and the undo itself
 * is never logged, so pressing undo twice cannot cancel the cancel.
 */
export function undoAction(db: Database.Database, id: number, now: Date = new Date()): void {
  const run = db.transaction((): void => {
    const row = db
      .prepare(`SELECT ${CHIP_COLUMNS} FROM action_log WHERE id = ?`)
      .get(id) as ChipDbRow | undefined;
    if (row === undefined) throw new UndoNotFoundError(id);

    if (row.action === "status-batch") {
      for (const [vacancyId, prev] of parseBatch(row.batch)) {
        const exists = db.prepare("SELECT 1 FROM vacancies WHERE id = ?").get(vacancyId);
        if (exists === undefined) continue;
        const current = db
          .prepare("SELECT status FROM vacancy_state WHERE vacancy_id = ?")
          .get(vacancyId) as { status: VacancyStatus } | undefined;
        if ((current?.status ?? "none") !== row.next_status) continue;
        setVacancyState(db, vacancyId, { status: prev }, now);
      }
    } else if (row.action === "status") {
      const vacancyId = row.vacancy_id;
      if (vacancyId === null) throw new UndoNotFoundError(id);
      setVacancyState(db, vacancyId, { status: row.prev_status ?? "none" }, now);
    } else if (row.action === "tag-delete") {
      const snapshot = parseTagSnapshot(row.tag_json);
      if (snapshot === null) throw new UndoNotFoundError(id);
      restoreTag(db, snapshot, now);
    } else {
      const unp = row.unp;
      if (unp === null) throw new UndoNotFoundError(id);
      if (row.action === "hide-employer") unhideEmployer(db, unp);
      else hideEmployer(db, unp, row.company, now);
    }

    db.prepare("DELETE FROM action_log WHERE id = ?").run(id);
  });

  run();
}
