/**
 * Runs once when the Next.js server boots: opens `data/app.db`, which creates
 * the file and applies the schema on a fresh machine. Without it the database
 * would only appear on the first request that happens to need it.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getDatabase } = await import("./lib/db");
  getDatabase();
}
