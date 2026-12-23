import type { VacancySummary } from "@/core/domain/models";
import type { ThemeId } from "@/core/domain/settings";
import type { DetailPageState } from "@/core/use-cases/detail-page";
import type { ListPageState } from "@/core/use-cases/list-page";
import type { StateCommand } from "@/core/use-cases/state-commands";
import type { SidebarState } from "@/core/use-cases/sidebar";
import type { SyncStatus } from "@/core/use-cases/sync-status";
import { TagRequestError, type TagClient } from "@/lib/tag-client";

/**
 * A refused or unreachable client request. `status` is the HTTP status, or 0
 * when the request never reached the server or the answer was unreadable.
 */
export class AppDataError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AppDataError";
    this.status = status;
  }
}

/** The HTTP status behind a failed client call, for the Russian error words. */
export function errorStatus(error: unknown): number {
  if (error instanceof AppDataError) return error.status;
  if (error instanceof TagRequestError) return error.status;
  return 0;
}

/** The raw list address parameters, parsed by the core on the server side. */
export interface ListScreenParams {
  tab?: string | null;
  shown?: string | null;
  q?: string | null;
  tags?: string | null;
  tagsMode?: string | null;
}

/**
 * Everything the screens read and do, with no transport in sight. The HTTP
 * implementation is the first one; a desktop IPC or Android SQLite bridge
 * implements the same interface later without touching a component.
 */
export interface AppDataClient {
  sidebar(): Promise<{ model: SidebarState; now: Date }>;
  listPage(params: ListScreenParams): Promise<{ model: ListPageState; now: Date }>;
  detailPage(id: string): Promise<{ model: DetailPageState; now: Date } | null>;
  listWindow(params: URLSearchParams): Promise<{ items: VacancySummary[]; total: number }>;
  syncStatus(): Promise<SyncStatus>;
  /** Desktop answers with the child process id; the in-process Android crawl answers null. */
  startSync(): Promise<{ pid: number | null }>;
  setAutoSync(enabled: boolean): Promise<{ autoSync: boolean }>;
  setTextScale(percent: number): Promise<{ textScale: number }>;
  setTheme(theme: ThemeId): Promise<{ theme: ThemeId }>;
  applyState(command: StateCommand): Promise<void>;
  undo(id: number): Promise<void>;
  tags: TagClient;
}
