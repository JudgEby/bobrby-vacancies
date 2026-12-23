import type { TagRef, TagSummary, VacancySummary } from "@/core/domain/models";
import type { DetailPageState } from "@/core/use-cases/detail-page";
import type { ListPageState } from "@/core/use-cases/list-page";
import type { SidebarState } from "@/core/use-cases/sidebar";
import type { SyncStatus } from "@/core/use-cases/sync-status";
import type { BobrbyAppBridge, DesktopMethod } from "@/lib/desktop-bridge";
import { TagRequestError, type TagClient } from "@/lib/tag-client";

import { AppDataError, type AppDataClient } from "./app-data";

function failure(reply: { status: number; error: string }, tag: boolean): never {
  if (tag) throw new TagRequestError(reply.status, reply.error);
  throw new AppDataError(reply.status, reply.error);
}

/** One IPC request, with bridge failures turned into the client's error classes. */
async function request<T>(
  bridge: BobrbyAppBridge,
  method: DesktopMethod,
  payload: unknown,
  tag = false,
): Promise<T> {
  const reply = await bridge.invoke(method, payload);
  if (!reply.ok) failure(reply, tag);
  return (reply as { ok: true; value: T }).value;
}

function dated<T>(answer: { model: T; now: string }): { model: T; now: Date } {
  const now = new Date(answer.now);
  if (Number.isNaN(now.getTime())) throw new AppDataError(0, "invalid timestamp");
  return { model: answer.model, now };
}

/** The tag dictionary over IPC with the same cache rules as the HTTP client. */
function createDesktopTagClient(bridge: BobrbyAppBridge): TagClient {
  let cached: Promise<TagSummary[]> | null = null;
  const drop = (): void => {
    cached = null;
  };

  return {
    list(): Promise<TagSummary[]> {
      if (cached === null) {
        cached = request<{ tags: TagSummary[] }>(bridge, "tags.list", undefined, true).then(
          (answer) => answer.tags,
        );
        cached.catch(() => {
          cached = null;
        });
      }
      return cached;
    },

    async create(name, color, vacancyId) {
      const payload =
        vacancyId === undefined ? { name, color } : { name, color, vacancyId };
      const answer = await request<{ tag: TagRef }>(bridge, "tags.create", payload, true);
      drop();
      return answer.tag;
    },

    async update(id, name, color) {
      const answer = await request<{ tag: TagRef }>(
        bridge,
        "tags.update",
        { id, name, color },
        true,
      );
      drop();
      return answer.tag;
    },

    async remove(id) {
      await request<unknown>(bridge, "tags.remove", { id }, true);
      drop();
    },

    async attach(vacancyId, tagId) {
      await request<unknown>(bridge, "tags.attach", { vacancyId, tagId }, true);
      drop();
    },

    async detach(vacancyId, tagId) {
      await request<unknown>(bridge, "tags.detach", { vacancyId, tagId }, true);
      drop();
    },
  };
}

/**
 * The desktop renderer's `AppDataClient`: every screen call goes through the
 * preload bridge to the Electron main process, which answers from the same
 * shared use cases and SQLite database, with no local HTTP server.
 */
export function createDesktopAppDataClient(bridge: BobrbyAppBridge): AppDataClient {
  return {
    async sidebar() {
      const answer = await request<{ model: SidebarState; now: string }>(
        bridge,
        "sidebar",
        undefined,
      );
      return dated(answer);
    },

    async listPage(params) {
      const answer = await request<{ model: ListPageState; now: string }>(bridge, "listPage", {
        tab: params.tab ?? null,
        shown: params.shown ?? null,
        q: params.q ?? null,
        tags: params.tags ?? null,
        tagsMode: params.tagsMode ?? null,
      });
      return dated(answer);
    },

    async detailPage(id) {
      let answer: { model: DetailPageState; now: string } | null;
      try {
        answer = await request<{ model: DetailPageState; now: string } | null>(
          bridge,
          "detailPage",
          { id },
        );
      } catch (error) {
        if (error instanceof AppDataError && error.status === 404) return null;
        throw error;
      }
      return answer === null ? null : dated(answer);
    },

    async listWindow(params) {
      return request<{ items: VacancySummary[]; total: number }>(bridge, "listWindow", {
        tab: params.get("tab"),
        q: params.get("q"),
        tags: params.get("tags"),
        tagsMode: params.get("tagsMode"),
        offset: params.get("offset"),
        limit: params.get("limit"),
      });
    },

    async syncStatus() {
      return request<SyncStatus>(bridge, "syncStatus", undefined);
    },

    async startSync() {
      const answer = await request<{ pid?: unknown }>(bridge, "startSync", undefined);
      return { pid: typeof answer.pid === "number" ? answer.pid : null };
    },

    async setAutoSync(enabled) {
      return request<{ autoSync: boolean }>(bridge, "setAutoSync", enabled);
    },

    async setTextScale(percent) {
      return request<{ textScale: number }>(bridge, "setTextScale", percent);
    },

    async setTheme(theme) {
      return request<{ theme: typeof theme }>(bridge, "setTheme", theme);
    },

    async applyState(command) {
      await request<unknown>(bridge, "applyState", command);
    },

    async undo(id) {
      await request<unknown>(bridge, "undo", { id });
    },

    tags: createDesktopTagClient(bridge),
  };
}
