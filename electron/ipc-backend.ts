import { AppDataError, type AppDataClient, type ListScreenParams } from "../app/_data/app-data";
import type { TagColor } from "../core/domain/tags";
import type { StateCommand } from "../core/use-cases/state-commands";
import type { DesktopReply } from "../lib/desktop-bridge";
import type { DesktopDeviceSyncController } from "../lib/device-sync-types";
import { TagRequestError } from "../lib/tag-client";

const LIST_WINDOW_KEYS = ["tab", "q", "tags", "tagsMode", "offset", "limit"] as const;

function ok(value: unknown): DesktopReply {
  return { ok: true, value };
}

function invalidPayload(): DesktopReply {
  return { ok: false, status: 400, error: "invalid payload" };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function errorReply(error: unknown): DesktopReply {
  if (error instanceof AppDataError || error instanceof TagRequestError) {
    return { ok: false, status: error.status, error: error.message };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, status: 500, error: message };
}

function listParams(value: unknown): ListScreenParams | null {
  const source = record(value);
  if (source === null) return null;
  const read = (key: string): string | null | undefined => {
    const raw = source[key];
    if (raw === null || raw === undefined) return null;
    return typeof raw === "string" ? raw : undefined;
  };
  const tab = read("tab");
  const shown = read("shown");
  const q = read("q");
  const tags = read("tags");
  const tagsMode = read("tagsMode");
  if ([tab, shown, q, tags, tagsMode].some((entry) => entry === undefined)) return null;
  return {
    tab: tab ?? null,
    shown: shown ?? null,
    q: q ?? null,
    tags: tags ?? null,
    tagsMode: tagsMode ?? null,
  };
}

/**
 * Turns one renderer request into a serializable reply: screen clocks become
 * ISO strings, and the statuses of the old HTTP routes survive the IPC hop as
 * an envelope instead of being flattened into an Error message.
 */
export function createDesktopIpcHandler(
  client: AppDataClient,
  deviceSync?: DesktopDeviceSyncController,
): (method: string, payload: unknown) => Promise<DesktopReply> {
  const sync = (): DesktopDeviceSyncController => {
    if (deviceSync === undefined) throw new Error("device sync is not available");
    return deviceSync;
  };
  return async (method, payload) => {
    try {
      switch (method) {
        case "sidebar": {
          const answer = await client.sidebar();
          return ok({ model: answer.model, now: answer.now.toISOString() });
        }

        case "listPage": {
          const params = listParams(payload);
          if (params === null) return invalidPayload();
          const answer = await client.listPage(params);
          return ok({ model: answer.model, now: answer.now.toISOString() });
        }

        case "detailPage": {
          const source = record(payload);
          if (source === null || typeof source.id !== "string") return invalidPayload();
          const answer = await client.detailPage(source.id);
          return ok(
            answer === null
              ? null
              : { model: answer.model, now: answer.now.toISOString() },
          );
        }

        case "listWindow": {
          const source = record(payload);
          if (source === null) return invalidPayload();
          const query = new URLSearchParams();
          for (const key of LIST_WINDOW_KEYS) {
            const value = source[key];
            if (value === undefined || value === null) continue;
            if (typeof value !== "string") return invalidPayload();
            query.set(key, value);
          }
          return ok(await client.listWindow(query));
        }

        case "syncStatus":
          return ok(await client.syncStatus());

        case "startSync": {
          const answer = await client.startSync();
          return ok({ pid: typeof answer.pid === "number" ? answer.pid : null });
        }

        case "setAutoSync":
          if (typeof payload !== "boolean") return invalidPayload();
          return ok(await client.setAutoSync(payload));

        case "setTextScale":
          if (typeof payload !== "number") return invalidPayload();
          return ok(await client.setTextScale(payload));

        case "setTheme":
          if (typeof payload !== "string") return invalidPayload();
          return ok(await client.setTheme(payload as Parameters<AppDataClient["setTheme"]>[0]));

        case "applyState":
          if (record(payload) === null) return invalidPayload();
          await client.applyState(payload as StateCommand);
          return ok({ ok: true });

        case "undo": {
          const source = record(payload);
          if (source === null || typeof source.id !== "number") return invalidPayload();
          await client.undo(source.id);
          return ok({ ok: true });
        }

        case "tags.list": {
          const tags = await client.tags.list();
          return ok({ tags });
        }

        case "tags.create": {
          const source = record(payload);
          if (source === null) return invalidPayload();
          const { name, color, vacancyId } = source;
          if (
            typeof name !== "string" ||
            typeof color !== "string" ||
            (vacancyId !== undefined && typeof vacancyId !== "number")
          ) {
            return invalidPayload();
          }
          const tag = await client.tags.create(name, color as TagColor, vacancyId);
          return ok({ tag });
        }

        case "tags.update": {
          const source = record(payload);
          if (source === null) return invalidPayload();
          const { id, name, color } = source;
          if (typeof id !== "number" || typeof name !== "string" || typeof color !== "string") {
            return invalidPayload();
          }
          const tag = await client.tags.update(id, name, color as TagColor);
          return ok({ tag });
        }

        case "tags.remove": {
          const source = record(payload);
          if (source === null || typeof source.id !== "number") return invalidPayload();
          await client.tags.remove(source.id);
          return ok({ ok: true });
        }

        case "tags.attach":
        case "tags.detach": {
          const source = record(payload);
          if (
            source === null ||
            typeof source.vacancyId !== "number" ||
            typeof source.tagId !== "number"
          ) {
            return invalidPayload();
          }
          if (method === "tags.attach") {
            await client.tags.attach(source.vacancyId, source.tagId);
          } else {
            await client.tags.detach(source.vacancyId, source.tagId);
          }
          return ok({ ok: true });
        }

        case "deviceSync.state":
          return ok(await sync().state());

        case "deviceSync.open":
          return ok(await sync().open());

        case "deviceSync.close":
          return ok(await sync().close());

        case "deviceSync.forget": {
          const source = record(payload);
          if (source === null || typeof source.id !== "string") return invalidPayload();
          return ok(await sync().forget(source.id));
        }

        case "deviceSync.answerReplace": {
          const source = record(payload);
          if (source === null || typeof source.accept !== "boolean") return invalidPayload();
          return ok(await sync().answerReplace(source.accept));
        }

        case "deviceSync.newCode":
          return ok(await sync().newCode());

        case "deviceSync.acknowledge":
          return ok(await sync().acknowledge());

        case "deviceSync.leave":
          return ok(await sync().leave());

        default:
          return { ok: false, status: 400, error: "unknown method" };
      }
    } catch (error) {
      return errorReply(error);
    }
  };
}
