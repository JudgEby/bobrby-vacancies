/**
 * The program version shown in the settings view.
 *
 * Next.js inlines `NEXT_PUBLIC_*` values at build time, so the number is baked
 * into the bundle by `next.config.ts` from `package.json`; at test time the
 * variable is read straight from the environment. A missing value must never
 * break the page, so the fallback is a valid version, not an empty line.
 */
export const UNKNOWN_VERSION = "0.0.0";

export function appVersion(env: Partial<NodeJS.ProcessEnv> = process.env): string {
  const value = env.NEXT_PUBLIC_APP_VERSION?.trim();
  return value === undefined || value === "" ? UNKNOWN_VERSION : value;
}
