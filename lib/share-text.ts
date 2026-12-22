/**
 * The text Android's share sheet receives for one vacancy: title, full
 * description, every recognised phone and e-mail, and the bobr.by listing
 * link. A contact that failed validation keeps its raw text and carries the
 * same «распознано приблизительно» mark the card shows, so the receiver knows
 * the digits may be off.
 */
export interface ShareContact {
  kind: "phone" | "email";
  value: string | null;
  valueRaw: string | null;
  valid: boolean;
}

export interface ShareVacancy {
  title: string;
  descriptionText: string;
  url: string;
  contacts: readonly ShareContact[];
}

const APPROXIMATE_NOTE = " (распознано приблизительно)";

export function buildVacancyShareText(vacancy: ShareVacancy): string {
  const sections: string[] = [];

  const title = vacancy.title.trim();
  if (title !== "") sections.push(title);

  const description = vacancy.descriptionText.trim();
  if (description !== "") sections.push(description);

  const contactLines: string[] = [];
  for (const contact of vacancy.contacts) {
    const text = (contact.value ?? contact.valueRaw ?? "").trim();
    if (text === "") continue;
    const label = contact.kind === "phone" ? "Телефон" : "Почта";
    const note = contact.valid ? "" : APPROXIMATE_NOTE;
    contactLines.push(`${label}: ${text}${note}`);
  }
  if (contactLines.length > 0) sections.push(contactLines.join("\n"));

  const url = vacancy.url.trim();
  if (url !== "") sections.push(url);

  return sections.join("\n\n");
}
