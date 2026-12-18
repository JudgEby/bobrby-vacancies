/** Owner data for that vacancy cannot be written because the row is absent. */
export class UnknownVacancyError extends Error {
  constructor(public readonly vacancyId: number) {
    super(`no vacancy with id ${vacancyId}`);
    this.name = "UnknownVacancyError";
  }
}

/** A name the dictionary already holds, under the same case- and ё-folding key. */
export class TagNameTakenError extends Error {
  constructor(name: string) {
    super(`tag name already taken: ${name}`);
    this.name = "TagNameTakenError";
  }
}

/** An id the dictionary does not hold: deleted meanwhile, or a typo. */
export class TagNotFoundError extends Error {
  constructor(id: number) {
    super(`no tag ${id}`);
    this.name = "TagNotFoundError";
  }
}

/** An undo was asked for a chip the log no longer holds. */
export class UndoNotFoundError extends Error {
  constructor(id: number) {
    super(`no logged action ${id}`);
    this.name = "UndoNotFoundError";
  }
}

/** A hide was asked for a vacancy whose card printed no UNP. */
export class MissingEmployerError extends Error {
  constructor(vacancyId: number) {
    super(`vacancy ${vacancyId} has no employer UNP`);
    this.name = "MissingEmployerError";
  }
}
