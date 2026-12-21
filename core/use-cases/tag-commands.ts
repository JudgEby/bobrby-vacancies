import { UnknownVacancyError } from "../domain/errors";
import type { TagRef } from "../domain/models";
import { isTagColor, normaliseTagName, TAG_NAME_MAX } from "../domain/tags";
import type { Repositories } from "../ports/repositories";

/** One change to the dictionary. A card's menu may create with a vacancy. */
export type TagCommand =
  | { action: "create"; name: string; color: string; vacancyId?: number }
  | { action: "update"; id: number; name: string; color: string }
  | { action: "delete"; id: number };

/** Exactly the keys each action takes; `vacancyId` is the optional one. */
const COMMAND_KEYS: Record<TagCommand["action"], string[]> = {
  create: ["action", "name", "color", "vacancyId"],
  update: ["action", "id", "name", "color"],
  delete: ["action", "id"],
};

const REQUIRED_KEYS: Record<TagCommand["action"], string[]> = {
  create: ["action", "name", "color"],
  update: ["action", "id", "name", "color"],
  delete: ["action", "id"],
};

export type ParseTagResult =
  | { ok: true; command: TagCommand }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/**
 * A name as the dictionary takes it: trimmed, inner spaces collapsed, one to
 * `TAG_NAME_MAX` characters. A longer one is refused rather than cut, so a
 * mis-typed word is never silently saved short.
 */
function parseName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0 || trimmed.length > TAG_NAME_MAX) return null;
  return normaliseTagName(trimmed);
}

/**
 * Turns a dictionary request into a command, with the same strictness as the
 * list's own commands: nothing defaulted, nothing silently ignored.
 */
export function parseTagCommand(input: unknown): ParseTagResult {
  if (!isRecord(input)) return { ok: false, error: "body must be an object" };

  const action = input.action;
  if (typeof action !== "string" || !Object.hasOwn(COMMAND_KEYS, action)) {
    return { ok: false, error: "unknown action" };
  }
  const name = action as TagCommand["action"];

  for (const key of Object.keys(input)) {
    if (!COMMAND_KEYS[name].includes(key)) return { ok: false, error: `unexpected field: ${key}` };
  }
  for (const key of REQUIRED_KEYS[name]) {
    if (!(key in input)) return { ok: false, error: `missing field: ${key}` };
  }

  if (name === "delete") {
    if (!isPositiveId(input.id)) return { ok: false, error: "id must be a positive integer" };
    return { ok: true, command: { action: name, id: input.id } };
  }

  const tagName = parseName(input.name);
  if (tagName === null) return { ok: false, error: `name must be 1-${TAG_NAME_MAX} characters` };
  if (!isTagColor(input.color)) return { ok: false, error: "unknown colour" };

  if (name === "update") {
    if (!isPositiveId(input.id)) return { ok: false, error: "id must be a positive integer" };
    return { ok: true, command: { action: name, id: input.id, name: tagName, color: input.color } };
  }

  if (!("vacancyId" in input)) {
    return { ok: true, command: { action: name, name: tagName, color: input.color } };
  }
  if (!isPositiveId(input.vacancyId)) {
    return { ok: false, error: "vacancyId must be a positive integer" };
  }
  return {
    ok: true,
    command: { action: name, name: tagName, color: input.color, vacancyId: input.vacancyId },
  };
}

/**
 * Writes one dictionary command. Creating with a vacancy attaches the new tag to
 * it in the same transaction, so a card never shows a tag the list behind it
 * does not know about.
 */
export async function applyTagCommand(
  repos: Repositories,
  command: TagCommand,
  now: Date = new Date(),
): Promise<TagRef> {
  if (command.action === "update") {
    return repos.tags.update(command.id, command.name, command.color, now);
  }

  if (command.action === "delete") {
    // The cards are read before the row goes: the links cascade with it, and the
    // chip must remember what to reattach.
    return repos.transaction(async (tx) => {
      const vacancyIds = await tx.tags.vacancyIdsFor(command.id);
      const tag = await tx.tags.delete(command.id, now);
      await tx.actions.record({ action: "tag-delete", tag, vacancyIds }, now);
      return tag;
    });
  }

  return repos.transaction(async (tx) => {
    if (command.vacancyId !== undefined) {
      if ((await tx.vacancies.getFacts(command.vacancyId)) === null) {
        throw new UnknownVacancyError(command.vacancyId);
      }
    }
    const tag = await tx.tags.create(command.name, command.color, now);
    if (command.vacancyId !== undefined) {
      await tx.tags.setVacancyTag(command.vacancyId, tag.id, true, now);
    }
    return tag;
  });
}
