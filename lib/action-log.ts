import type Database from "better-sqlite3";

import {
  hideEmployer,
  setVacancyState,
  unhideEmployer,
  UnknownVacancyError,
  type VacancyStatus,
} from "./repository";

/**
 * How many actions the strip can hold. One chip per object means a long session
 * never piles up several entries for the same vacancy, so twenty cover a wide
 * stretch of work and keep the table small forever.
 */
export const ACTION_LOG_LIMIT = 20;

export type LoggedAction = "status" | "hide-employer" | "unhide-employer";

/** One change worth offering to undo. Notes are absent on purpose. */
export type NewAction =
  | { action: "status"; vacancyId: number; prev: VacancyStatus; next: VacancyStatus }
  | { action: "hide-employer"; unp: string; company: string | null }
  | { action: "unhide-employer"; unp: string; company: string | null };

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
  created_at: string;
}

const CHIP_COLUMNS = `id, action, vacancy_id, unp, title, company, prev_status, next_status, created_at`;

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
 * Reverses one chip: a status press puts the status it replaced back, a hide is
 * lifted, a restore re-hides. The chip is dropped and the undo itself is never
 * logged, so pressing undo twice cannot cancel the cancel.
 */
export function undoAction(db: Database.Database, id: number, now: Date = new Date()): void {
  const run = db.transaction((): void => {
    const row = db
      .prepare(`SELECT ${CHIP_COLUMNS} FROM action_log WHERE id = ?`)
      .get(id) as ChipDbRow | undefined;
    if (row === undefined) throw new UndoNotFoundError(id);

    if (row.action === "status") {
      const vacancyId = row.vacancy_id;
      if (vacancyId === null) throw new UndoNotFoundError(id);
      setVacancyState(db, vacancyId, { status: row.prev_status ?? "none" }, now);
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
