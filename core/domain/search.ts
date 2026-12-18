/**
 * The search field's text, capped so a hand-typed address cannot carry an
 * unbounded string into every query and every link.
 */
export const SEARCH_MAX_LENGTH = 100;

/**
 * What a search compares: lower case, `ё` written as `е`, every run of
 * whitespace as one space. SQLite's own `lower()` folds ASCII only, so the
 * folding happens here, in code both sides of a query can share.
 */
export function normaliseSearchText(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

/**
 * The search word from the address: trimmed, inner spaces collapsed, capped.
 * A missing value and blank text both mean "no search", so a cleared field and
 * a hand-typed `?q=` behave the same way.
 */
export function parseSearchQuery(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed === "") return null;
  return trimmed.slice(0, SEARCH_MAX_LENGTH);
}
