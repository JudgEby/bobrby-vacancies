import { UndoNotFoundError } from "../domain/errors";
import type { VacancyStatus } from "../domain/models";
import type { Repositories } from "../ports/repositories";

/**
 * Reverses one chip of the action log: a status press puts the status it
 * replaced back, a hide is lifted, a restore re-hides. A batch chip puts every
 * card back, but only while the card still carries the status the batch wrote —
 * a later mark on that card is the owner's newer word and stays. The chip is
 * dropped and the undo itself is never logged, so pressing undo twice cannot
 * cancel the cancel.
 */
export async function undoAction(
  repos: Repositories,
  id: number,
  now: Date = new Date(),
): Promise<void> {
  await repos.transaction(async (tx) => {
    const entry = await tx.actions.getEntry(id);
    if (entry === null) throw new UndoNotFoundError(id);

    if (entry.action === "status-batch") {
      const facts = await tx.vacancies.getFactsMany(entry.batch.map(([vacancyId]) => vacancyId));
      const byPrev = new Map<VacancyStatus, number[]>();
      for (const [vacancyId, prev] of entry.batch) {
        const current = facts.get(vacancyId);
        if (current === undefined) continue;
        if (current.status !== entry.nextStatus) continue;
        const group = byPrev.get(prev) ?? [];
        group.push(vacancyId);
        byPrev.set(prev, group);
      }
      for (const [prev, ids] of byPrev) {
        await tx.state.setVacancyStatusMany(ids, prev, now);
      }
    } else if (entry.action === "status") {
      if (entry.vacancyId === null) throw new UndoNotFoundError(id);
      await tx.state.setVacancyState(entry.vacancyId, { status: entry.prevStatus ?? "none" }, now);
    } else if (entry.action === "tag-delete") {
      const snapshot = entry.tag;
      if (snapshot === null) throw new UndoNotFoundError(id);
      await tx.tags.restore(snapshot, now);
    } else {
      if (entry.unp === null) throw new UndoNotFoundError(id);
      if (entry.action === "hide-employer") await tx.state.unhideEmployer(entry.unp, now);
      else await tx.state.hideEmployer(entry.unp, entry.company, now);
    }

    await tx.actions.remove(id);
  });
}
