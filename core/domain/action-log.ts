import type { TagSnapshot, VacancyStatus } from "./models";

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
      tag: { id: number; name: string; color: string };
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

/** One row of the log as undo reads it: the chip plus what it remembers. */
export interface ActionLogEntry extends ActionChip {
  vacancyId: number | null;
  unp: string | null;
  batch: [number, VacancyStatus][];
  tag: TagSnapshot | null;
}

/**
 * The pairs a batch chip remembers: the vacancy and the status to put back.
 * Anything that is not such a list — an older chip before the column existed —
 * reads as an empty batch rather than a crash.
 */
export function parseBatch(text: string | null): [number, VacancyStatus][] {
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
export function parseTagSnapshot(text: string | null): TagSnapshot | null {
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
