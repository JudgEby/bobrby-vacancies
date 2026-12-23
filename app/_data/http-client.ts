import type { VacancySummary } from "@/core/domain/models";
import type { DetailPageState } from "@/core/use-cases/detail-page";
import type { ListPageState } from "@/core/use-cases/list-page";
import type { SidebarState } from "@/core/use-cases/sidebar";
import { createTagClient } from "@/lib/tag-client";

import { AppDataError, type AppDataClient, type ListScreenParams } from "./app-data";

function messageOf(body: unknown): string {
  if (typeof body === "object" && body !== null && "error" in body) {
    const error = (body as { error?: unknown }).error;
    if (typeof error === "string" && error !== "") return error;
  }
  return "request failed";
}

/**
 * One JSON request whose failures all become `AppDataError`: an HTTP error
 * keeps its status, an unreachable server or a non-JSON answer is status 0.
 */
async function requestJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch {
    throw new AppDataError(0, "network error");
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) throw new AppDataError(response.status, messageOf(body));
  if (body === null) throw new AppDataError(0, "invalid response");
  return body as T;
}

function postJson(fetchImpl: typeof fetch, url: string, body?: unknown): Promise<unknown> {
  return requestJson(fetchImpl, url, {
    method: "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function screenQuery(params: ListScreenParams): string {
  const query = new URLSearchParams();
  for (const key of ["tab", "shown", "q", "tags", "tagsMode"] as const) {
    const value = params[key];
    if (value !== undefined && value !== null && value !== "") query.set(key, value);
  }
  const text = query.toString();
  return text === "" ? "" : `?${text}`;
}

interface ScreenAnswer<T> {
  model: T;
  now: string;
}

function dated<T>(answer: ScreenAnswer<T>): { model: T; now: Date } {
  const now = new Date(answer.now);
  if (Number.isNaN(now.getTime())) throw new AppDataError(0, "invalid timestamp");
  return { model: answer.model, now };
}

/**
 * The HTTP implementation of `AppDataClient`: calls the screen routes and the
 * existing action routes of the local server. A standalone browser build or the
 * static Vite preview reaches `/api` through the same origin (proxied in dev).
 */
export function createHttpAppDataClient(fetchImpl: typeof fetch = fetch): AppDataClient {
  return {
    async sidebar() {
      const answer = await requestJson<ScreenAnswer<SidebarState>>(
        fetchImpl,
        "/api/screen/sidebar",
        { cache: "no-store" },
      );
      return dated(answer);
    },

    async listPage(params) {
      const answer = await requestJson<ScreenAnswer<ListPageState>>(
        fetchImpl,
        `/api/screen/list${screenQuery(params)}`,
        { cache: "no-store" },
      );
      return dated(answer);
    },

    async detailPage(id) {
      try {
        const answer = await requestJson<ScreenAnswer<DetailPageState>>(
          fetchImpl,
          `/api/screen/detail?id=${encodeURIComponent(id)}`,
          { cache: "no-store" },
        );
        return dated(answer);
      } catch (error) {
        if (error instanceof AppDataError && error.status === 404) return null;
        throw error;
      }
    },

    async listWindow(params) {
      return requestJson<{ items: VacancySummary[]; total: number }>(
        fetchImpl,
        `/api/list?${params.toString()}`,
        { cache: "no-store" },
      );
    },

    async syncStatus() {
      return requestJson<Awaited<ReturnType<AppDataClient["syncStatus"]>>>(
        fetchImpl,
        "/api/sync/status",
        { cache: "no-store" },
      );
    },

    async startSync() {
      const answer = await postJson(fetchImpl, "/api/sync");
      const pid = (answer as { pid?: unknown }).pid;
      return { pid: typeof pid === "number" ? pid : null };
    },

    async setAutoSync(enabled) {
      const answer = await postJson(fetchImpl, "/api/settings", { autoSync: enabled });
      return { autoSync: (answer as { autoSync: boolean }).autoSync };
    },

    async setTextScale(percent) {
      const answer = await postJson(fetchImpl, "/api/settings", { textScale: percent });
      return { textScale: (answer as { textScale: number }).textScale };
    },

    async setTheme(theme) {
      const answer = await postJson(fetchImpl, "/api/settings", { theme });
      return { theme: (answer as { theme: typeof theme }).theme };
    },

    async applyState(command) {
      await postJson(fetchImpl, "/api/state", command);
    },

    async undo(id) {
      await postJson(fetchImpl, "/api/undo", { id });
    },

    tags: createTagClient(fetchImpl),
  };
}

/** The one HTTP client the browser screens share. */
export const httpAppDataClient: AppDataClient = createHttpAppDataClient();
