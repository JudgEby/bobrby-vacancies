import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { UndoNotFoundError } from "../core/domain/errors";
import { applyStateCommand } from "../core/use-cases/state-commands";
import { undoAction } from "../core/use-cases/undo";
import { readRecentActions } from "../lib/action-log";
import { setVacancyState, upsertVacancy } from "../lib/repository";
import { makeCard } from "./helpers/card";
import { createTestDatabase, type TestDatabase } from "./helpers/database";

const NOW = new Date("2026-12-10T12:00:00.000Z");

let test: TestDatabase;
let repos: Repositories;

beforeEach(() => {
  test = createTestDatabase();
  repos = createDesktopRepositories(test.db);
});

afterEach(() => test.close());

function statusOf(vacancyId: number): string {
  const row = test.db
    .prepare("SELECT status FROM vacancy_state WHERE vacancy_id = ?")
    .get(vacancyId) as { status: string } | undefined;
  return row?.status ?? "none";
}

describe("core undo", () => {
  it("restores the status a mark replaced and drops the chip", async () => {
    const id = upsertVacancy(test.db, makeCard(), NOW).id;
    await applyStateCommand(repos, { action: "status", id, status: "hidden" }, NOW);
    await undoAction(repos, readRecentActions(test.db)[0].id, NOW);
    expect(statusOf(id)).toBe("none");
    expect(readRecentActions(test.db)).toEqual([]);
  });

  it("refuses a chip that is not there", async () => {
    await expect(undoAction(repos, 999, NOW)).rejects.toThrow(UndoNotFoundError);
  });

  it("undoes the newest mark of one card, not the chip it replaced", async () => {
    const id = upsertVacancy(test.db, makeCard(), NOW).id;
    await applyStateCommand(repos, { action: "status", id, status: "favorite" }, NOW);
    await applyStateCommand(repos, { action: "status", id, status: "responded" }, NOW);
    // A newer mark of the same card replaced the earlier chip, so the one chip
    // left can only undo the newer mark and returns the card to favourite.
    expect(readRecentActions(test.db)).toHaveLength(1);

    await undoAction(repos, readRecentActions(test.db)[0].id, NOW);

    expect(statusOf(id)).toBe("favorite");
    expect(readRecentActions(test.db)).toEqual([]);
  });

  it("leaves a card alone when it was marked again after the batch", async () => {
    const first = upsertVacancy(test.db, makeCard({ externalId: "15_1" }), NOW).id;
    const second = upsertVacancy(test.db, makeCard({ externalId: "15_2" }), NOW).id;
    await applyStateCommand(repos, { action: "status-many", ids: [first, second], status: "hidden" }, NOW);
    // The owner changed their mind about the second card only.
    setVacancyState(test.db, second, { status: "responded" }, new Date(NOW.getTime() + 1000));

    await undoAction(repos, readRecentActions(test.db)[0].id, NOW);

    expect(statusOf(first)).toBe("none");
    expect(statusOf(second)).toBe("responded");
  });
});
