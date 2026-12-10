"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { addressDepth, lastVisibleIndex, nextPage, PAGE_SIZE } from "@/lib/list-paging";
import type { VacancySummary, VacancyTab } from "@/lib/repository";
import { listAddressParams } from "@/lib/search";

import { VacancyCard } from "./vacancy-card";

/** How close the end of the list gets before the next page is asked for. */
const LOAD_MARGIN_PX = 1200;

/** How many windows one load may skip past rows a crawl inserted above it. */
const MAX_SKIPS = 3;

/** What is on screen, kept in a ref so the loader never reads a stale closure. */
interface FeedView {
  rows: VacancySummary[];
  total: number;
  /** A request is on its way; a second one would ask for the same offset. */
  busy: boolean;
  /** A failure paused the automatic loading until the owner presses «Повторить». */
  paused: boolean;
  /**
   * Bumped whenever the server replaces the rows. A page that was in flight
   * when that happened describes the old list and must not be applied.
   */
  generation: number;
}

export interface VacancyFeedProps {
  /** The cards the server rendered: the first page, or a deeper slice after a reload. */
  initialItems: VacancySummary[];
  /** How many cards the current tab holds; the scroll stops here. */
  initialTotal: number;
  tab: VacancyTab;
  /** The word the list is narrowed to; every further page asks for the same one. */
  query: string | null;
  /** Frozen when the page was rendered, so appended cards print dates the same way. */
  now: Date;
}

/**
 * The list of cards with its endless scroll. The server renders the first
 * page; this island appends the pages after it as the owner approaches the
 * bottom, and keeps the depth in the address (`?shown=180`) so a reload, a mark
 * or a finished crawl comes back to the same place instead of the top.
 */
export function VacancyFeed({ initialItems, initialTotal, tab, query, now }: VacancyFeedProps) {
  const [rows, setRows] = useState(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const sentinel = useRef<HTMLDivElement | null>(null);
  /**
   * The cards, in the order the server sent them: the measurement reads a
   * child's position by its row index, so nothing but a card may live here.
   */
  const section = useRef<HTMLElement | null>(null);
  /** The depth the address currently carries, so it is written only on a change. */
  const address = useRef<number | null>(null);
  const view = useRef<FeedView>({
    rows: initialItems,
    total: initialTotal,
    busy: false,
    paused: false,
    generation: 0,
  });

  // A server refresh — a mark, a note, a finished crawl — is the truth: it
  // comes back at the depth the address carries, and the scroll re-grows from
  // there instead of the list collapsing to the first page.
  useEffect(() => {
    const current = view.current;
    current.rows = initialItems;
    current.total = initialTotal;
    current.paused = false;
    current.generation += 1;
    // `busy` is left alone: a page already in flight owns the one-request
    // guard, and its answer is dropped by the generation check below.
    setRows(initialItems);
    setTotal(initialTotal);
    setFailed(false);
  }, [initialItems, initialTotal]);

  const loadMore = useCallback(async () => {
    const current = view.current;
    if (current.busy || current.paused || current.rows.length >= current.total) return;

    current.busy = true;
    const generation = current.generation;
    setLoading(true);
    try {
      let offset = current.rows.length;
      const params = new URLSearchParams({
        tab,
        offset: String(offset),
        limit: String(PAGE_SIZE),
      });
      if (query !== null) params.set("q", query);
      for (let attempt = 0; attempt < MAX_SKIPS; attempt += 1) {
        const response = await fetch(`/api/list?${params}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`list ${response.status}`);
        const answer = (await response.json()) as { items: VacancySummary[]; total: number };

        // A refresh replaced the rows while this page was in flight; its rows
        // are newer than this answer, so the answer is dropped.
        if (current.generation !== generation) return;

        const step = nextPage({
          shown: current.rows,
          knownTotal: current.total,
          offset,
          items: answer.items,
          total: answer.total,
        });
        if (step.kind === "append") {
          current.rows = [...current.rows, ...step.add];
          current.total = step.total;
          setRows(current.rows);
          setTotal(step.total);
          // The rows-length effect measures after the render: measuring here
          // would read the cards before React has put them in the document.
          return;
        }

        if (step.kind === "end") {
          // Nothing new and the tab did not grow: the honest bottom.
          current.total = current.rows.length;
          setTotal(current.rows.length);
          return;
        }
        current.total = step.total;
        setTotal(step.total);
        offset = step.offset;
      }

      // Growth that never resolved into a page: stop rather than ask forever.
      current.total = current.rows.length;
      setTotal(current.rows.length);
    } catch {
      if (current.generation === generation) {
        current.paused = true;
        setFailed(true);
      }
    } finally {
      current.busy = false;
      setLoading(false);
    }
  }, [tab, query]);

  // The address carries what the viewport needs, not the deepest point ever
  // read: a reload at the top must render one page, not the whole session's
  // scroll. The whole number of pages covering the lowest visible card is
  // written once per change, and the server turns it into rows.
  const syncAddress = useCallback(() => {
    const node = section.current;
    if (node === null) return;

    const index = lastVisibleIndex(
      node.children.length,
      (position) => (node.children[position] as HTMLElement).getBoundingClientRect().top,
      window.innerHeight,
    );
    if (index < 0) return;

    const depth = addressDepth(index + 1, view.current.total);
    if (depth === address.current) return;
    address.current = depth;
    // Next.js keeps the native history call in its router, so the next
    // router.refresh() renders this page at this depth.
    const params = listAddressParams(tab, query);
    params.set("shown", String(depth));
    window.history.replaceState(null, "", `/?${params}`);
  }, [tab, query]);

  // One measurement per frame, however fast the wheel turns.
  useEffect(() => {
    let frame = 0;
    const measure = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncAddress();
      });
    };

    syncAddress();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [syncAddress]);

  // The end of the list comes near the viewport.
  useEffect(() => {
    const node = sentinel.current;
    if (node === null) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: `${LOAD_MARGIN_PX}px 0px` },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [loadMore]);

  // After an append or a server refresh the sentinel can already be in range
  // and no crossing event will fire, so its position is checked once per new
  // row — and the address is rewritten from where the viewport now sits.
  useEffect(() => {
    const node = sentinel.current;
    if (node === null) return;
    syncAddress();
    if (node.getBoundingClientRect().top < window.innerHeight + LOAD_MARGIN_PX) void loadMore();
  }, [rows.length, loadMore, syncAddress]);

  function retry(): void {
    view.current.paused = false;
    setFailed(false);
    void loadMore();
  }

  const last = rows[rows.length - 1];
  const hasMore = rows.length < total;
  /** The address of the no-JavaScript «Показать ещё», carrying tab, search and depth. */
  const moreHref =
    last === undefined
      ? ""
      : `/?${(() => {
          const params = listAddressParams(tab, query);
          params.set("shown", String(rows.length + PAGE_SIZE));
          return params.toString();
        })()}#card-${last.id}`;

  let status: ReactNode = null;
  if (failed) {
    status = (
      <>
        Не удалось догрузить.{" "}
        <button type="button" className="feed-retry" onClick={retry}>
          Повторить
        </button>
      </>
    );
  } else if (loading) {
    status = "Загружаю ещё…";
  } else if (!hasMore && rows.length > PAGE_SIZE) {
    status = "Это все вакансии";
  }

  return (
    <>
      <section ref={section} className="cards" aria-label="Вакансии">
        {rows.map((vacancy) => (
          <VacancyCard key={vacancy.id} vacancy={vacancy} now={now} tab={tab} query={query} />
        ))}
      </section>

      <div ref={sentinel} className="feed-sentinel" aria-hidden="true" />
      {status === null ? null : (
        <p className="feed-note" role="status">
          {status}
        </p>
      )}

      {/* Without JavaScript the island never runs: the list pages by a plain
          link, and the address jumps to the last card the owner had read. */}
      {hasMore && last !== undefined ? (
        <noscript>
          <p className="feed-note">
            <a href={moreHref}>Показать ещё {PAGE_SIZE}</a>
          </p>
        </noscript>
      ) : null}
    </>
  );
}
