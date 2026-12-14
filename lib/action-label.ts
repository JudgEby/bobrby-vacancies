import type { VacancyStatus } from "./repository";

/**
 * The Russian name of an action for its chip in the undo strip. A press is
 * named by the status it set; clearing a mark is named by what was cleared,
 * because one «Снял отметку» for four different marks would read all the same.
 *
 * Kept apart from `action-log.ts` so the browser bundle can name a chip without
 * pulling SQLite in through the repository.
 */
export function chipLabel(
  chip:
    | { action: "status"; prevStatus: VacancyStatus | null; nextStatus: VacancyStatus | null }
    | { action: "status-batch"; nextStatus: VacancyStatus | null }
    | { action: "hide-employer" }
    | { action: "unhide-employer" }
    | { action: "tag-delete"; title: string },
): string {
  if (chip.action === "status-batch") {
    switch (chip.nextStatus) {
      case "favorite":
        return "В избранное";
      case "responded":
        return "Ответил";
      case "hidden":
        return "Не интересно";
      default:
        return "Снял отметку";
    }
  }
  switch (chip.action) {
    case "status":
      switch (chip.nextStatus) {
        case "favorite":
          return "В избранное";
        case "responded":
          return "Ответил";
        case "hidden":
          return "Не интересно";
        case "none":
          switch (chip.prevStatus) {
            case "favorite":
              return "Убрал из избранного";
            case "hidden":
              return "Вернул в список";
            case "responded":
              return "Снял отметку «ответил»";
            default:
              return "Снял отметку";
          }
        default:
          return "Изменил отметку";
      }
    case "hide-employer":
      return "Скрыл работодателя";
    case "unhide-employer":
      return "Вернул работодателя";
    case "tag-delete":
      return `Удалил тэг · ${chip.title}`;
  }
}

/**
 * What a failed undo tells the owner, by the server's answer. Its own 409 case
 * exists because that answer is the owner's own doing: the deleted tag's name is
 * held by a newer tag, and only they can free it.
 */
export function undoErrorMessage(status: number): string {
  if (status === 404) return "Возможно, действие уже отменено — список обновлён.";
  if (status === 409) {
    return "Тэг с таким именем уже есть — удалите его, чтобы вернуть прежний.";
  }
  return "Не удалось отменить. Попробуйте ещё раз.";
}
