"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useRuntime } from "@/app/_ui/runtime";
import type { TagRef, TagSummary } from "@/lib/repository";
import { rememberScroll } from "@/lib/scroll-anchor";
import { TagRequestError } from "@/lib/tag-client";
import { sortTags, tagErrorMessage, type TagColor } from "@/lib/tags";

import { TagChip } from "./tag-chip";
import { TagMenu } from "./tag-menu";

export interface VacancyTagsProps {
  vacancyId: number;
  /** The tags the server rendered with the card. */
  initialTags: TagRef[];
}

/**
 * One vacancy's tags: the chips, the «+» and the menu behind it.
 *
 * The island draws a press at once and tells the server afterwards. It does not
 * refresh the page per press: the list behind a menu would jump under the
 * owner's cursor between two tags. One refresh comes when the menu closes after
 * a change, so the bar's counts and «Найдено» follow once; a «×» has no menu and
 * refreshes at once.
 */
export function VacancyTags({ vacancyId, initialTags }: VacancyTagsProps) {
  const { client, refresh } = useRuntime();
  const tags = client.tags;
  const [attached, setAttached] = useState<TagRef[]>(initialTags);
  const [open, setOpen] = useState(false);
  const [dictionary, setDictionary] = useState<TagSummary[] | null>(null);
  const [pending, setPending] = useState<number[]>([]);
  /** A refused press on an existing tag; shown at the menu's level. */
  const [error, setError] = useState<string | null>(null);
  /** A refused create; shown under the form that asked for it. */
  const [formError, setFormError] = useState<string | null>(null);
  const [busyCreate, setBusyCreate] = useState(false);
  /** Whether the screen is behind the server since this menu opened. */
  const dirty = useRef(false);
  /** The presses still on their way; closing waits for them before refreshing. */
  const inflight = useRef<Promise<unknown>[]>([]);
  const box = useRef<HTMLDivElement | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
    setFormError(null);
    // A press still on its way counts as a change: the page must refresh when it
    // lands, or the bar would keep the numbers from before it.
    if (!dirty.current && inflight.current.length === 0) return;
    dirty.current = false;
    // A refresh before the last press lands would render the bar without it:
    // the owner would see a count one short of the chips on the cards.
    const waiting = inflight.current;
    inflight.current = [];
    const doRefresh = (): void => {
      rememberScroll();
      refresh();
    };
    if (waiting.length === 0) {
      doRefresh();
      return;
    }
    void Promise.allSettled(waiting).then(doRefresh);
  }, [refresh]);

  // The dictionary is read when the menu first opens, once for the whole page.
  useEffect(() => {
    if (!open) return;
    let live = true;
    tags
      .list()
      .then((tags) => {
        if (live) setDictionary(tags);
      })
      .catch(() => {
        if (live) setError(tagErrorMessage(0));
      });
    return () => {
      live = false;
    };
  }, [open, tags]);

  // Escape and a press outside close it, the way a menu is expected to behave.
  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent): void {
      if (box.current !== null && !box.current.contains(event.target as Node)) close();
    }
    function onKey(event: KeyboardEvent): void {
      if (event.key === "Escape") close();
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  function word(cause: unknown): string {
    return tagErrorMessage(cause instanceof TagRequestError ? cause.status : 0);
  }

  function toggle(tagId: number): void {
    const tag = dictionary?.find((entry) => entry.id === tagId);
    if (tag === undefined || pending.includes(tagId)) return;

    const wasAttached = attached.some((entry) => entry.id === tagId);
    setError(null);
    setPending((list) => [...list, tagId]);
    setAttached((list) =>
      wasAttached
        ? list.filter((entry) => entry.id !== tagId)
        : sortTags([...list, { id: tag.id, name: tag.name, color: tag.color }]),
    );

    const request = wasAttached
      ? tags.detach(vacancyId, tagId)
      : tags.attach(vacancyId, tagId);
    inflight.current.push(request.catch(() => undefined));

    request
      .then(() => {
        dirty.current = true;
      })
      .catch((cause: unknown) => {
        setAttached((list) =>
          wasAttached
            ? sortTags([...list, { id: tag.id, name: tag.name, color: tag.color }])
            : list.filter((entry) => entry.id !== tagId),
        );
        setError(word(cause));
      })
      .finally(() => setPending((list) => list.filter((id) => id !== tagId)));
  }

  function create(name: string, color: TagColor): Promise<boolean> {
    setBusyCreate(true);
    setFormError(null);
    // Marked dirty before the request: the new tag belongs to this card either
    // way the server answers, and closing waits for the answer before it draws.
    dirty.current = true;
    const request = tags.create(name, color, vacancyId);
    inflight.current.push(request.catch(() => undefined));
    return request
      .then((tag) => {
        setDictionary((list) => sortTags([...(list ?? []), { ...tag, count: 1 }]));
        setAttached((list) => sortTags([...list, tag]));
        return true;
      })
      .catch((cause: unknown) => {
        setFormError(word(cause));
        return false;
      })
      .finally(() => setBusyCreate(false));
  }

  function remove(tagId: number): void {
    const tag = attached.find((entry) => entry.id === tagId);
    if (tag === undefined) return;
    setError(null);
    setAttached((list) => list.filter((entry) => entry.id !== tagId));
    tags
      .detach(vacancyId, tagId)
      .then(() => {
        rememberScroll();
        refresh();
      })
      .catch((cause: unknown) => {
        setAttached((list) => sortTags([...list, tag]));
        setError(word(cause));
      });
  }

  const showMenuError = (error ?? formError) !== null && (!open || dictionary === null);

  return (
    <div className="card-tags" aria-label="Тэги вакансии" ref={box}>
      {attached.map((tag) => (
        <TagChip key={tag.id} tag={tag} onRemove={() => remove(tag.id)} />
      ))}

      <button
        type="button"
        className="tag-add"
        aria-label={attached.length === 0 ? undefined : "Добавить тэг"}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {attached.length === 0 ? "+ тэг" : "+"}
      </button>

      {open && dictionary !== null ? (
        <TagMenu
          anchor={box}
          tags={dictionary}
          attached={attached.map((tag) => tag.id)}
          pending={pending}
          error={error}
          formError={formError}
          busyCreate={busyCreate}
          onToggle={toggle}
          onCreate={create}
          onClose={close}
        />
      ) : null}

      {showMenuError ? <p className="tag-error">{error ?? formError}</p> : null}
    </div>
  );
}
