import { AppDataError, type AppDataClient } from "../../app/_data/app-data";
import {
  MissingEmployerError,
  TagNameTakenError,
  TagNotFoundError,
  UndoNotFoundError,
  UnknownVacancyError,
} from "../../core/domain/errors";
import type { TagRef, TagSummary } from "../../core/domain/models";
import {
  AUTO_SYNC_KEY,
  parseTextScale,
  parseTheme,
  TEXT_SCALE_KEY,
  THEME_KEY,
} from "../../core/domain/settings";
import { TAG_NAME_TAKEN_MESSAGE, type TagColor } from "../../core/domain/tags";
import type { Repositories } from "../../core/ports/repositories";
import { buildDetailPage } from "../../core/use-cases/detail-page";
import { buildListPage } from "../../core/use-cases/list-page";
import { listWindow } from "../../core/use-cases/list-window";
import { buildSidebar } from "../../core/use-cases/sidebar";
import {
  applyStateCommand,
  parseStateCommand,
  type StateCommand,
} from "../../core/use-cases/state-commands";
import { buildSyncStatus } from "../../core/use-cases/sync-status";
import { applyTagCommand, parseTagCommand } from "../../core/use-cases/tag-commands";
import { undoAction } from "../../core/use-cases/undo";
import { TagRequestError, type TagClient } from "../../lib/tag-client";

export interface InProcessAppDataClientDeps {
  repos: Repositories;
  startSync(): Promise<{ pid: number | null }>;
  now?: () => Date;
}

function stateError(error: unknown): never {
  if (error instanceof UnknownVacancyError) throw new AppDataError(404, "vacancy not found");
  if (error instanceof MissingEmployerError) {
    throw new AppDataError(409, "vacancy has no employer UNP");
  }
  if (error instanceof TagNotFoundError) throw new AppDataError(404, "tag not found");
  throw error;
}

function tagRequestError(error: unknown): never {
  if (error instanceof TagNameTakenError) throw new TagRequestError(409, TAG_NAME_TAKEN_MESSAGE);
  if (error instanceof TagNotFoundError) throw new TagRequestError(404, "tag not found");
  if (error instanceof UnknownVacancyError) throw new TagRequestError(404, "vacancy not found");
  throw error;
}

/**
 * The tag dictionary in process, with the same caching rules as the HTTP tag
 * client and the same error statuses the routes answered: one cached `list()`
 * promise, dropped by every write and by a failed read.
 */
function createInProcessTagClient(repos: Repositories, now: () => Date): TagClient {
  let cached: Promise<TagSummary[]> | null = null;
  const drop = (): void => {
    cached = null;
  };

  async function runCommand(command: unknown): Promise<TagRef> {
    const parsed = parseTagCommand(command);
    if (!parsed.ok) throw new TagRequestError(400, parsed.error);
    try {
      return await applyTagCommand(repos, parsed.command, now());
    } catch (error) {
      return tagRequestError(error);
    }
  }

  return {
    list(): Promise<TagSummary[]> {
      if (cached === null) {
        cached = repos.tags.list();
        cached.catch(() => {
          cached = null;
        });
      }
      return cached;
    },
    async create(name: string, color: TagColor, vacancyId?: number): Promise<TagRef> {
      const command =
        vacancyId === undefined
          ? { action: "create", name, color }
          : { action: "create", name, color, vacancyId };
      const tag = await runCommand(command);
      drop();
      return tag;
    },
    async update(id: number, name: string, color: TagColor): Promise<TagRef> {
      const tag = await runCommand({ action: "update", id, name, color });
      drop();
      return tag;
    },
    async remove(id: number): Promise<void> {
      await runCommand({ action: "delete", id });
      drop();
    },
    async attach(vacancyId: number, tagId: number): Promise<void> {
      try {
        await applyStateCommand(repos, { action: "tag-add", id: vacancyId, tagId }, now());
      } catch (error) {
        tagRequestError(error);
      }
      drop();
    },
    async detach(vacancyId: number, tagId: number): Promise<void> {
      try {
        await applyStateCommand(repos, { action: "tag-remove", id: vacancyId, tagId }, now());
      } catch (error) {
        tagRequestError(error);
      }
      drop();
    },
  };
}

/**
 * One implementation of `AppDataClient` over shared repositories, shared by
 * the Android in-process client and the Electron main process: every screen
 * read and every action goes straight to the shared use cases, with no HTTP
 * and no server. Only starting a crawl differs per platform and is injected.
 */
export function createInProcessAppDataClient(deps: InProcessAppDataClientDeps): AppDataClient {
  const { repos } = deps;
  const now = deps.now ?? ((): Date => new Date());

  return {
    async sidebar() {
      const at = now();
      const model = await buildSidebar(repos, at);
      return { model, now: at };
    },

    async listPage(params) {
      const at = now();
      const model = await buildListPage(
        repos,
        params.tab ?? undefined,
        at,
        params.shown ?? undefined,
        params.q ?? undefined,
        params.tags ?? undefined,
        params.tagsMode ?? undefined,
      );
      return { model, now: at };
    },

    async detailPage(id) {
      const at = now();
      const model = await buildDetailPage(repos, id, at);
      return model === null ? null : { model, now: at };
    },

    async listWindow(params) {
      const result = await listWindow(
        repos,
        {
          tab: params.get("tab") ?? undefined,
          q: params.get("q") ?? undefined,
          tags: params.get("tags") ?? undefined,
          tagsMode: params.get("tagsMode") ?? undefined,
          offset: params.get("offset"),
          limit: params.get("limit"),
        },
        now(),
      );
      if (!result.ok) throw new AppDataError(400, result.error);
      return { items: result.items, total: result.total };
    },

    syncStatus() {
      return buildSyncStatus(repos, now());
    },

    startSync() {
      return deps.startSync();
    },

    async setAutoSync(enabled) {
      await repos.settings.set(AUTO_SYNC_KEY, enabled ? "1" : "0", now());
      return { autoSync: enabled };
    },

    async setTextScale(percent) {
      const parsed = parseTextScale(String(percent));
      if (parsed === null) throw new AppDataError(400, "textScale is not on the 90-150 grid");
      await repos.settings.set(TEXT_SCALE_KEY, String(parsed), now());
      return { textScale: parsed };
    },

    async setTheme(theme) {
      const parsed = parseTheme(theme);
      if (parsed === null) throw new AppDataError(400, "theme is not one of the palettes");
      await repos.settings.set(THEME_KEY, parsed, now());
      return { theme: parsed };
    },

    async applyState(command: StateCommand) {
      const parsed = parseStateCommand(command);
      if (!parsed.ok) throw new AppDataError(400, parsed.error);
      try {
        await applyStateCommand(repos, parsed.command, now());
      } catch (error) {
        stateError(error);
      }
    },

    async undo(id) {
      try {
        await undoAction(repos, id, now());
      } catch (error) {
        if (error instanceof UndoNotFoundError) throw new AppDataError(404, "action not found");
        if (error instanceof TagNameTakenError) {
          throw new AppDataError(409, TAG_NAME_TAKEN_MESSAGE);
        }
        throw error;
      }
    },

    tags: createInProcessTagClient(repos, now),
  };
}
