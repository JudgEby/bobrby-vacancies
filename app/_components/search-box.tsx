"use client";

import { useEffect, useRef, type FormEvent, type MouseEvent } from "react";

import { AppLink } from "@/app/_ui/app-link";
import { useRuntime } from "@/app/_ui/runtime";
import type { VacancyTab } from "@/lib/repository";
import { parseSearchQuery, searchHref, searchTarget, SEARCH_DELAY_MS } from "@/lib/search";
import { tagFilterParams, type TagFilterState } from "@/lib/tag-filter";

/**
 * The search field above the list. Typing pauses for a moment, then the address
 * gains `?q=` and the server renders the narrowed list; pressing Enter searches
 * at once. Without JavaScript the form is a plain GET, so the same address is
 * built by the browser.
 *
 * The box compares a typed word with the address the page is *actually* on, not
 * with the last one it built itself: the browser's back and forward buttons move
 * the list without the box knowing, and a stale memory would leave the input
 * showing an old word and make Enter do nothing.
 */
export function SearchBox({
  initialQuery,
  tab,
  filter,
}: {
  initialQuery: string;
  tab: VacancyTab;
  filter: TagFilterState;
}) {
  const { searchParams, navigate } = useRuntime();
  const liveQuery = parseSearchQuery(searchParams.get("q") ?? undefined);
  /** The live address, read through a ref so a timer never sees a stale render. */
  const address = useRef(searchHref({ tab, query: liveQuery, filter }));
  address.current = searchHref({ tab, query: liveQuery, filter });
  const timer = useRef<number | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  // Back and forward move the list; the field follows it.
  useEffect(() => {
    const node = input.current;
    const live = liveQuery ?? "";
    if (node !== null && node.value !== live) node.value = live;
  }, [liveQuery]);

  function search(text: string): void {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const href = searchTarget({ tab, query: liveQuery, filter }, text, address.current);
    if (href === null) return;
    navigate(href);
  }

  function schedule(text: string): void {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      search(text);
    }, SEARCH_DELAY_MS);
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    search(String(data.get("q") ?? ""));
  }

  /**
   * The cross inside the field. It is a link first, so it clears the search with
   * JavaScript off; with JavaScript it also drops the pending pause, empties the
   * field at once and keeps the cursor in it.
   */
  function clear(event: MouseEvent<HTMLAnchorElement>): void {
    const node = input.current;
    if (node === null) return;
    event.preventDefault();
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    node.value = "";
    node.focus();
    search("");
  }

  return (
    <form className="search-bar" action="/" method="get" role="search" onSubmit={submit}>
      <div className="search-field">
        <input
          ref={input}
          className="search-input"
          type="search"
          name="q"
          defaultValue={initialQuery}
          aria-label="Поиск по вакансиям"
          placeholder="Найти слово, например «грузчик»"
          autoComplete="off"
          onChange={(event) => schedule(event.currentTarget.value)}
        />
        {/* Hidden by CSS while the field is empty (`:placeholder-shown`), so no
            script is needed to decide when the cross is worth showing. */}
        <AppLink
          className="search-reset"
          href={searchHref({ tab, query: null, filter })}
          aria-label="Очистить поиск"
          title="Очистить поиск"
          onClick={clear}
        >
          {/* Drawn, not typed: a font glyph never sits exactly in the middle of its circle. */}
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
            <path
              d="M1.5 1.5l7 7M8.5 1.5l-7 7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </AppLink>
      </div>
      {/* The default tab writes no parameter, so a `null` search is the bare `/`. */}
      {searchHref({ tab, query: null, filter }) === "/" ? null : (
        <input type="hidden" name="tab" value={tab} />
      )}
      {/* A word typed into the plain GET form keeps the tags the list is filtered by. */}
      {[...tagFilterParams(filter)].map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </form>
  );
}
