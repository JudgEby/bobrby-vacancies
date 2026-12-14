import { normaliseSearchText } from "./search";

/**
 * The tag dictionary's pure rules: the palette, how a name is trimmed and
 * folded, and the words a failure is printed with. Kept free of SQLite and
 * React so the browser islands and the tests may import it.
 */
export const TAG_COLORS = [
  "green",
  "ochre",
  "blue",
  "violet",
  "teal",
  "rose",
  "brown",
  "grey",
] as const;

/** A palette key, never a hex value: the look lives in `globals.css`. */
export type TagColor = (typeof TAG_COLORS)[number];

/** The Russian name of each swatch, for its screen-reader label. */
export const TAG_COLOR_LABEL: Record<TagColor, string> = {
  green: "зелёный",
  ochre: "охра",
  blue: "синий",
  violet: "фиолетовый",
  teal: "бирюзовый",
  rose: "розовый",
  brown: "коричневый",
  grey: "серый",
};

export const TAG_NAME_MAX = 30;

/** What a name that is already in the dictionary answers. */
export const TAG_NAME_TAKEN_MESSAGE = "Такой тэг уже есть";

export function isTagColor(value: unknown): value is TagColor {
  return typeof value === "string" && (TAG_COLORS as readonly string[]).includes(value);
}

/** A name as it is stored: inner spaces collapsed, trimmed, capped. */
export function normaliseTagName(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, TAG_NAME_MAX);
}

/**
 * The key the duplicate rule compares: two names differing only by case or by
 * `ё` are one tag. Folding is shared with the search field, so the two never
 * drift into different ideas of «the same word».
 */
export function tagNameKey(name: string): string {
  return normaliseSearchText(normaliseTagName(name));
}

/** Alphabetical in the owner's own alphabet: `ё` stands beside `е`. */
export function sortTags<T extends { name: string }>(tags: readonly T[]): T[] {
  return [...tags].sort((left, right) => left.name.localeCompare(right.name, "ru"));
}

/** What a failed tag request tells the owner, by the server's answer. */
export function tagErrorMessage(status: number): string {
  if (status === 409) return TAG_NAME_TAKEN_MESSAGE;
  if (status === 404) return "Не удалось сохранить: вакансия или тэг уже исчезли.";
  return "Не удалось сохранить. Попробуйте ещё раз.";
}
