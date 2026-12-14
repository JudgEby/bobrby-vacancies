import type Database from "better-sqlite3";

import { recordAction } from "./action-log";
import {
  TagNotFoundError,
  UnknownVacancyError,
  hideEmployer,
  setVacancyState,
  setVacancyTag,
  unhideEmployer,
  type VacancyStatus,
} from "./repository";

/**
 * The longest note the owner can write on one vacancy. Enforced here, in the
 * textarea's `maxLength` and by the parse below, so a long paste cannot reach
 * SQLite through any of them.
 */
export const NOTE_MAX_LENGTH = 2000;

/** One change the list screen asks for. The route turns a JSON body into this. */
export type StateCommand =
  | { action: "status"; id: number; status: VacancyStatus }
  | { action: "status-many"; ids: number[]; status: VacancyStatus }
  | { action: "note"; id: number; note: string | null }
  | { action: "hide-employer"; id: number }
  | { action: "unhide-employer"; unp: string }
  | { action: "tag-add"; id: number; tagId: number }
  | { action: "tag-remove"; id: number; tagId: number };

/**
 * How many cards one bulk mark may carry. A number this large covers a whole
 * tab; beyond it something is wrong with the caller, not with the owner.
 */
export const BULK_MAX_IDS = 1000;

export type ParseStateResult =
  | { ok: true; command: StateCommand }
  | { ok: false; error: string };

const STATUSES: VacancyStatus[] = ["none", "favorite", "responded", "hidden"];

/** Exactly the keys each action takes: nothing extra, nothing missing. */
const COMMAND_KEYS: Record<StateCommand["action"], string[]> = {
  status: ["action", "id", "status"],
  "status-many": ["action", "ids", "status"],
  note: ["action", "id", "note"],
  "hide-employer": ["action", "id"],
  "unhide-employer": ["action", "unp"],
  "tag-add": ["action", "id", "tagId"],
  "tag-remove": ["action", "id", "tagId"],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVacancyStatus(value: unknown): value is VacancyStatus {
  return typeof value === "string" && (STATUSES as string[]).includes(value);
}

/**
 * The one rule for a note's text: trimmed, and an empty result stored as `null`.
 * The server and the note editor both use it, so what the block shows after a
 * save is exactly what the database holds.
 */
export function normaliseNote(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * What a failed `POST /api/state` tells the owner, by the server's answer. The
 * status buttons and the note both print this line, so the two islands cannot
 * drift into different sentences for the same failure.
 */
export function stateErrorMessage(status: number): string {
  if (status === 404) return "Вакансия не найдена — возможно, база обновилась.";
  if (status === 409) return "У этой вакансии нет УНП: скрыть работодателя нельзя.";
  return "Не удалось сохранить. Попробуйте ещё раз.";
}

/**
 * The mark a press of a status button leaves behind: pressing the current status
 * clears it, pressing another one replaces it. There is one status per vacancy,
 * so "clear" and "switch" are the only two outcomes.
 */
export function nextStatus(current: VacancyStatus, pressed: VacancyStatus): VacancyStatus {
  return current === pressed ? "none" : pressed;
}

/**
 * Turns a request body into a command. Every field is checked and nothing is
 * defaulted: a body that names a field its action does not take is rejected
 * rather than silently ignored, so a typo in a caller never writes half a change.
 * `error` is a developer-facing English sentence; the route answers 400.
 */
export function parseStateCommand(input: unknown): ParseStateResult {
  if (!isRecord(input)) return { ok: false, error: "body must be an object" };

  const action = input.action;
  if (typeof action !== "string" || !Object.hasOwn(COMMAND_KEYS, action)) {
    return { ok: false, error: "unknown action" };
  }
  const name = action as StateCommand["action"];
  const allowed = COMMAND_KEYS[name];

  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) return { ok: false, error: `unexpected field: ${key}` };
  }
  for (const key of allowed) {
    if (!(key in input)) return { ok: false, error: `missing field: ${key}` };
  }

  if (name === "unhide-employer") {
    const unp = input.unp;
    if (typeof unp !== "string" || !/^\d{9}$/.test(unp)) {
      return { ok: false, error: "unp must be 9 digits" };
    }
    return { ok: true, command: { action: name, unp } };
  }

  if (name === "status-many") {
    const ids = input.ids;
    if (!Array.isArray(ids)) return { ok: false, error: "ids must be an array" };
    if (ids.length === 0) return { ok: false, error: "ids must not be empty" };
    if (ids.length > BULK_MAX_IDS) {
      return { ok: false, error: `ids is longer than ${BULK_MAX_IDS} entries` };
    }
    for (const item of ids) {
      if (typeof item !== "number" || !Number.isInteger(item) || item < 1) {
        return { ok: false, error: "every id must be a positive integer" };
      }
    }
    if (new Set(ids).size !== ids.length) return { ok: false, error: "ids must not repeat" };
    if (!isVacancyStatus(input.status)) return { ok: false, error: "unknown status" };
    return {
      ok: true,
      command: { action: name, ids: ids as number[], status: input.status },
    };
  }

  const id = input.id;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1) {
    return { ok: false, error: "id must be a positive integer" };
  }

  if (name === "tag-add" || name === "tag-remove") {
    const tagId = input.tagId;
    if (typeof tagId !== "number" || !Number.isInteger(tagId) || tagId < 1) {
      return { ok: false, error: "tagId must be a positive integer" };
    }
    return { ok: true, command: { action: name, id, tagId } };
  }
  if (name === "status") {
    if (!isVacancyStatus(input.status)) return { ok: false, error: "unknown status" };
    return { ok: true, command: { action: name, id, status: input.status } };
  }
  if (name === "hide-employer") {
    return { ok: true, command: { action: name, id } };
  }

  const note = input.note;
  if (note !== null && typeof note !== "string") {
    return { ok: false, error: "note must be a string or null" };
  }
  if (note !== null && note.trim().length > NOTE_MAX_LENGTH) {
    return { ok: false, error: `note is longer than ${NOTE_MAX_LENGTH} characters` };
  }
  return { ok: true, command: { action: "note", id, note: note === null ? null : normaliseNote(note) } };
}

/**
 * The body of an undo request: exactly one field, a positive integer id. A body
 * with a spare field is a caller's mistake, not something to ignore.
 */
export function parseUndoId(input: unknown): { ok: true; id: number } | { ok: false; error: string } {
  if (!isRecord(input)) return { ok: false, error: "body must be an object" };
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== "id") return { ok: false, error: "body must be exactly an id" };

  const id = input.id;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1) {
    return { ok: false, error: "id must be a positive integer" };
  }
  return { ok: true, id };
}

/** A hide was asked for a vacancy whose card printed no UNP. */
export class MissingEmployerError extends Error {
  constructor(vacancyId: number) {
    super(`vacancy ${vacancyId} has no employer UNP`);
    this.name = "MissingEmployerError";
  }
}

/** The few columns a command needs before it can write its chip. */
function vacancyFacts(
  db: Database.Database,
  id: number,
): { title: string; company: string | null; unp: string | null; status: VacancyStatus } | null {
  const row = db
    .prepare(
      `SELECT v.title, v.company, v.unp, COALESCE(s.status, 'none') AS status
       FROM vacancies v
       LEFT JOIN vacancy_state s ON s.vacancy_id = v.id
       WHERE v.id = ?`,
    )
    .get(id) as
    | { title: string; company: string | null; unp: string | null; status: VacancyStatus }
    | undefined;
  return row ?? null;
}

/**
 * Writes one command. Throws `UnknownVacancyError` for an id the database does
 * not hold and `MissingEmployerError` when an employer hide has no UNP to hide;
 * both are turned into answers by the route, not by this layer.
 *
 * A change that actually changes something also leaves one chip in
 * `action_log`, in the same transaction: the strip can therefore never offer to
 * undo a half-applied command, and a note — which saves itself on every pause —
 * never enters the strip at all.
 */
export function applyStateCommand(
  db: Database.Database,
  command: StateCommand,
  now: Date = new Date(),
): void {
  const run = db.transaction((): void => {
    switch (command.action) {
      case "status": {
        const vacancy = vacancyFacts(db, command.id);
        if (vacancy === null) throw new UnknownVacancyError(command.id);
        setVacancyState(db, command.id, { status: command.status }, now);
        if (vacancy.status !== command.status) {
          recordAction(
            db,
            { action: "status", vacancyId: command.id, prev: vacancy.status, next: command.status },
            now,
          );
        }
        return;
      }
      case "status-many": {
        // Every card is read before anything is written, so an id that is not
        // in the database leaves the whole batch unwritten.
        const entries: { vacancyId: number; prev: VacancyStatus }[] = [];
        for (const id of command.ids) {
          const vacancy = vacancyFacts(db, id);
          if (vacancy === null) throw new UnknownVacancyError(id);
          if (vacancy.status !== command.status) entries.push({ vacancyId: id, prev: vacancy.status });
        }
        for (const entry of entries) {
          setVacancyState(db, entry.vacancyId, { status: command.status }, now);
        }
        if (entries.length > 0) {
          recordAction(db, { action: "status-batch", status: command.status, entries }, now);
        }
        return;
      }
      case "note":
        setVacancyState(db, command.id, { note: command.note }, now);
        return;
      case "tag-add": {
        // A tag press is cheap to repeat and cheap to undo by pressing again, so
        // it leaves no chip: one chip per vacancy belongs to the mark.
        if (vacancyFacts(db, command.id) === null) throw new UnknownVacancyError(command.id);
        const known = db.prepare("SELECT 1 FROM tags WHERE id = ?").get(command.tagId);
        if (known === undefined) throw new TagNotFoundError(command.tagId);
        setVacancyTag(db, command.id, command.tagId, true, now);
        return;
      }
      case "tag-remove": {
        if (vacancyFacts(db, command.id) === null) throw new UnknownVacancyError(command.id);
        setVacancyTag(db, command.id, command.tagId, false, now);
        return;
      }
      case "hide-employer": {
        const vacancy = vacancyFacts(db, command.id);
        if (vacancy === null) throw new UnknownVacancyError(command.id);
        if (vacancy.unp === null) throw new MissingEmployerError(command.id);

        // A second hide of the same employer changes nothing (the row is already
        // there), so it must not replace the chip that can actually undo it.
        const already = db
          .prepare("SELECT 1 FROM employer_hidden WHERE unp = ?")
          .get(vacancy.unp);
        hideEmployer(db, vacancy.unp, vacancy.company, now);
        if (already === undefined) {
          recordAction(
            db,
            { action: "hide-employer", unp: vacancy.unp, company: vacancy.company },
            now,
          );
        }
        return;
      }
      case "unhide-employer": {
        const company = db
          .prepare("SELECT company FROM employer_hidden WHERE unp = ?")
          .get(command.unp) as { company: string | null } | undefined;
        unhideEmployer(db, command.unp);
        if (company !== undefined) {
          recordAction(
            db,
            { action: "unhide-employer", unp: command.unp, company: company.company },
            now,
          );
        }
        return;
      }
    }
  });

  run();
}
