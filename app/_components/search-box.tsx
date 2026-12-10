"use client";

import { useRouter } from "next/navigation";
import { useRef, type FormEvent } from "react";

import type { VacancyTab } from "@/lib/repository";
import { parseSearchQuery, searchHref, SEARCH_DELAY_MS } from "@/lib/search";

/**
 * The search field above the list. Typing pauses for a moment, then the address
 * gains `?q=` and the server renders the narrowed list; pressing Enter searches
 * at once. Without JavaScript the form is a plain GET, so the same address is
 * built by the browser.
 */
export function SearchBox({ initialQuery, tab }: { initialQuery: string; tab: VacancyTab }) {
  const router = useRouter();
  const timer = useRef<number | null>(null);
  /** The address this box last produced, so an unchanged word asks for nothing. */
  const address = useRef(searchHref(tab, parseSearchQuery(initialQuery)));

  function search(text: string): void {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const href = searchHref(tab, parseSearchQuery(text));
    if (href === address.current) return;
    address.current = href;
    router.push(href);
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

  return (
    <form className="search-bar" action="/" method="get" role="search" onSubmit={submit}>
      <input
        className="search-input"
        type="search"
        name="q"
        defaultValue={initialQuery}
        aria-label="Поиск по вакансиям"
        placeholder="Найти слово, например «грузчик»"
        autoComplete="off"
        onChange={(event) => schedule(event.currentTarget.value)}
      />
      {/* The default tab writes no parameter, so `null` search is the bare `/`. */}
      {searchHref(tab, null) === "/" ? null : <input type="hidden" name="tab" value={tab} />}
    </form>
  );
}
