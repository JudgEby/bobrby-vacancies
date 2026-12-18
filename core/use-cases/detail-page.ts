import type { VacancyContactRow, VacancyDetail } from "../domain/models";
import type { Repositories } from "../ports/repositories";

/** A contact of the detail page: the recognised text plus the picture behind it. */
export interface DetailPageContact extends VacancyContactRow {
  /** `data:` URL of the stored PNG; null when the bytes were never stored. */
  imageUrl: string | null;
}

/** Everything `/vacancy/[id]` renders, computed once per request. */
export interface DetailPageState {
  vacancy: VacancyDetail;
  contacts: DetailPageContact[];
}

/**
 * The database id in the address bar. Only a plain run of ASCII digits is an
 * id: `12.5`, `1e3`, `-1`, ` 12` and a stray word are not, so a hand-typed or
 * mangled address never reaches the query as a different number.
 */
export function parseVacancyId(raw: string): number | null {
  if (!/^[0-9]+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * One vacancy for the detail page, or null when the address holds no vacancy.
 * The contact images are read in one call for the whole card, not one per
 * contact, because a card may carry three numbers.
 */
export async function buildDetailPage(
  repos: Repositories,
  rawId: string,
  now: Date = new Date(),
): Promise<DetailPageState | null> {
  const id = parseVacancyId(rawId);
  if (id === null) return null;

  const vacancy = await repos.vacancies.get(id, now);
  if (vacancy === null) return null;

  const images = await repos.vacancies.readContactImages(
    vacancy.contacts.map((contact) => contact.imageHash),
  );
  const contacts = vacancy.contacts.map((contact) => {
    const base64 = images.get(contact.imageHash);
    return {
      ...contact,
      imageUrl: base64 === undefined ? null : `data:image/png;base64,${base64}`,
    };
  });

  return { vacancy, contacts };
}
