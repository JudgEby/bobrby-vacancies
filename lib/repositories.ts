import type Database from "better-sqlite3";

import { createDesktopRepositories } from "../adapters/desktop/repositories";
import type { Repositories } from "../core/ports/repositories";
import { getDatabase } from "./db";

interface RepositoriesHolder {
  db: Database.Database;
  repositories: Repositories;
}

type GlobalWithRepositories = typeof globalThis & { __bobrbyRepositories?: RepositoriesHolder };

/**
 * The desktop repositories for the process's open database. The holder hangs
 * off `globalThis` beside the database handle so a Next.js dev reload keeps
 * one queue per handle, and a reopened database (tests) gets a fresh adapter.
 */
export function getRepositories(): Repositories {
  const holder = globalThis as GlobalWithRepositories;
  const db = getDatabase();
  const cached = holder.__bobrbyRepositories;
  if (cached === undefined || cached.db !== db) {
    const repositories = createDesktopRepositories(db);
    holder.__bobrbyRepositories = { db, repositories };
    return repositories;
  }
  return cached.repositories;
}
