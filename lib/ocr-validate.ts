/**
 * Turns the raw text an OCR engine produced into a usable contact value.
 *
 * Pure functions only: no database, no engine, no clock. A phone or an e-mail
 * that does not pass the check keeps `value: null` so the caller can store the
 * raw text and retry the image in a later sync.
 *
 * The accepted shapes are fixed by the design (`DESIGN_DOCUMENT_BOBRBY_VACANCIES.md`
 * §10): a Belarusian number printed with or without its country code, and an
 * e-mail that matches the usual shape. Everything else is approximate.
 */

export type ContactKind = "phone" | "email";

export interface ContactValidation {
  /** The stored form; null when the text is not a contact of this kind. */
  value: string | null;
  /** True when the text passed the check. */
  valid: boolean;
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/;

/**
 * `+375XXXXXXXXX`, `80XXXXXXXXX`, `375XXXXXXXXX` or a nine-digit local number.
 *
 * The local form is stored with the country code: the section is Belarusian,
 * so a bare `29 631 95 85` is a Minsk mobile number and a copy of it is useless
 * without `+375`.
 */
export function validatePhone(raw: string): ContactValidation {
  // Keep a leading plus and the digits; brackets, dashes and spaces are noise
  // the engine adds or the site printed.
  const cleaned = raw.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  const digits = cleaned.replace(/\D/g, "");

  if (cleaned.startsWith("+375") && digits.length === 12) return { value: `+${digits}`, valid: true };
  if (digits.startsWith("375") && digits.length === 12) return { value: `+${digits}`, valid: true };
  // 80 is the domestic prefix of the same number: 80 29 631-95-85.
  if (digits.length === 11 && digits.startsWith("80")) return { value: `+375${digits.slice(2)}`, valid: true };
  if (digits.length === 9) return { value: `+375${digits}`, valid: true };

  return { value: null, valid: false };
}

/** Lowercased, trimmed, and shaped like `name@domain.zone`. */
export function validateEmail(raw: string): ContactValidation {
  const value = raw.trim().toLowerCase();
  return EMAIL_PATTERN.test(value) ? { value, valid: true } : { value: null, valid: false };
}

export function validateContact(kind: ContactKind, raw: string): ContactValidation {
  return kind === "phone" ? validatePhone(raw) : validateEmail(raw);
}
