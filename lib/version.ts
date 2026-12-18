/**
 * The program version shown in the settings view and on the About page.
 *
 * Next.js inlines `NEXT_PUBLIC_*` values at build time only at a literal
 * `process.env.NAME` lookup; reading `process.env` through a variable or a
 * function parameter defeats that and leaves the fallback in the bundle. The
 * number itself is baked in by `next.config.ts` from `package.json`; at test
 * time the variable is read straight from the environment. A missing value
 * must never break the page, so the fallback is a valid version, not an empty
 * line.
 */
export const UNKNOWN_VERSION = "0.0.0";

export function appVersion(): string {
  const value = process.env.NEXT_PUBLIC_APP_VERSION;
  return value === undefined || value.trim() === "" ? UNKNOWN_VERSION : value.trim();
}
