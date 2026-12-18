import type Database from "better-sqlite3";

import { ACTION_LOG_LIMIT } from "../core/domain/action-log";
import type { ActionChip, LoggedAction, NewAction } from "../core/domain/action-log";
import { pluralVacancies } from "./format";
import { UnknownVacancyError, type VacancyStatus } from "./repository";

export { ACTION_LOG_LIMIT, parseBatch, parseTagSnapshot } from "../core/domain/action-log";
export type {
  ActionChip,
  ActionLogEntry,
  LoggedAction,
  NewAction,
} from "../core/domain/action-log";
export { UndoNotFoundError } from "../core/domain/errors";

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
