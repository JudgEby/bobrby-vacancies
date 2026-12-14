import type { TagRef, TagSummary } from "./repository";
import type { TagColor } from "./tags";

/** A refused tag request: the status is what the island words for the owner. */
export class TagRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "TagRequestError";
    this.status = status;
  }
}

/**
 * The browser's way to the tag dictionary and to one card's tags. Kept apart
 * from the components so a test can hand it a fake `fetch` and so the whole
 * page shares one reading of the dictionary: sixty cards open their menus
 * against a single request.
 */
export interface TagClient {
  list(): Promise<TagSummary[]>;
  create(name: string, color: TagColor, vacancyId?: number): Promise<TagRef>;
  update(id: number, name: string, color: TagColor): Promise<TagRef>;
  remove(id: number): Promise<void>;
  attach(vacancyId: number, tagId: number): Promise<void>;
  detach(vacancyId: number, tagId: number): Promise<void>;
}

export function createTagClient(fetchImpl: typeof fetch = fetch): TagClient {
  /** The dictionary as it was last read; every write drops it. */
  let cached: Promise<TagSummary[]> | null = null;

  async function request<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await fetchImpl(url, init);
    if (!response.ok) {
      throw new TagRequestError(response.status, `${url} answered ${response.status}`);
    }
    return (await response.json()) as T;
  }

  async function post<T>(body: unknown): Promise<T> {
    return request<T>("/api/tags", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function state(body: unknown): Promise<void> {
    await request<{ ok: true }>("/api/state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  return {
    list(): Promise<TagSummary[]> {
      if (cached === null) {
        cached = request<{ tags: TagSummary[] }>("/api/tags", { cache: "no-store" }).then(
          (answer) => answer.tags,
        );
        // A failed read must not be remembered as «the dictionary is empty».
        cached.catch(() => {
          cached = null;
        });
      }
      return cached;
    },

    async create(name, color, vacancyId) {
      const answer = await post<{ tag: TagRef }>(
        vacancyId === undefined
          ? { action: "create", name, color }
          : { action: "create", name, color, vacancyId },
      );
      cached = null;
      return answer.tag;
    },

    async update(id, name, color) {
      const answer = await post<{ tag: TagRef }>({ action: "update", id, name, color });
      cached = null;
      return answer.tag;
    },

    async remove(id) {
      await post<{ ok: true }>({ action: "delete", id });
      cached = null;
    },

    async attach(vacancyId, tagId) {
      await state({ action: "tag-add", id: vacancyId, tagId });
      cached = null;
    },

    async detach(vacancyId, tagId) {
      await state({ action: "tag-remove", id: vacancyId, tagId });
      cached = null;
    },
  };
}

/** The one client the islands share, so the dictionary is fetched once per page. */
export const tagClient: TagClient = createTagClient();
