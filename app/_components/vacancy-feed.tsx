"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { cardsLeaving } from "@/lib/bulk-mark";
import { addressDepth, lastVisibleIndex, nextPage, PAGE_SIZE } from "@/lib/list-paging";
import type { VacancySummary, VacancyTab } from "@/lib/repository";
import { isRestoring, rememberScroll, restoreScroll } from "@/lib/scroll-anchor";
import { depthHref, listApiParams } from "@/lib/search";
import type { TagFilterState } from "@/lib/tag-filter";
import {
  clearSelection,
  emptySelection,
  pruneSelection,
  selectRange,
  sweepApplies,
  sweepHeld,
  toggleCard,
  type SelectionState,
} from "@/lib/selection";

import { BulkBar } from "./bulk-bar";
import { VacancyCard } from "./vacancy-card";

/** How close the end of the list gets before the next page is asked for. */
const LOAD_MARGIN_PX = 1200;

/** How many windows one load may skip past rows a crawl inserted above it. */
const MAX_SKIPS = 3;

/** How long the goodbye of a batch's cards is waited out before the list
 * re-renders: the 0.31 s fade, the fallback that ends it, and the beat after it.
 */
const LEAVE_SETTLE_MS = 540;

/**
 * A layout effect in the browser, a passive one on the server render: the
 * server has no document to measure, and React warns about a layout effect
 * there.
 */
const useLayoutEffectOnClient = typeof window === "undefined" ? useEffect : useLayoutEffect;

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
  /** The tags the list is narrowed to; every further page asks for the same ones. */
  filter: TagFilterState;
  /** Frozen when the page was rendered, so appended cards print dates the same way. */
  now: Date;
}

/**
 * The list of cards with its endless scroll. The server renders the first
 * page; this island appends the pages after it as the owner approaches the
 * bottom, and keeps the depth in the address (`?shown=180`) so a reload, a mark
 * or a finished crawl comes back to the same place instead of the top.
 */
export function VacancyFeed({
  initialItems,
  initialTotal,
  tab,
  query,
  filter,
  now,
}: VacancyFeedProps) {
  const router = useRouter();
  const [rows, setRows] = useState(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState<SelectionState>(emptySelection);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<ReadonlySet<number>>(() => new Set());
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
  // there instead of the list collapsing to the first page. A layout effect,
  // so the new cards are in the document before the browser paints.
  useLayoutEffectOnClient(() => {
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

  // Next.js 16 scrolls the document to the top when a refresh retries after
  // the address was written natively (vercel/next.js#98323). The island that
  // started the refresh saved the list's place; here the new rows are in the
  // document, so it is put back. Runs on every new set of rows and does nothing
  // unless a refresh asked for it.
  useLayoutEffectOnClient(() => {
    // Only the rows the server sent ask for a restore: a page the endless
    // scroll appended in the meantime is not the refresh's answer and must not
    // swallow the memory before it lands.
    if (rows !== initialItems) return;
    restoreScroll(section.current);
  }, [rows, initialItems]);

  /** The ids in the order the cards are drawn: the ruler a Shift range uses. */
  const order = useMemo(() => rows.map((row) => row.id), [rows]);

  // A picked card can leave the list on its own — a mark on another screen, a
  // crawl that moved the rows. Keeping its id would count a card nobody sees.
  useEffect(() => {
    const present = new Set(rows.map((row) => row.id));
    setSelection((prev) => pruneSelection(prev, present));
  }, [rows]);

  // The sweep: the right button held down while the pointer crosses the list.
  const sweeping = useRef(false);
  const hovered = useRef<number | null>(null);
  /** When a card was last toggled by the sweep, so a fast pass never flips it twice. */
  const guarded = useRef(new Map<number, number>());

  useEffect(() => {
    const stop = (): void => {
      sweeping.current = false;
      hovered.current = null;
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  const toggleSelect = useCallback(
    (id: number, shift: boolean) => {
      setSelection((prev) => (shift ? selectRange(prev, order, id) : toggleCard(prev, id)));
    },
    [order],
  );

  const sweepToggle = useCallback((id: number) => {
    const now = Date.now();
    if (!sweepApplies(guarded.current.get(id), now)) return;
    guarded.current.set(id, now);
    setSelection((prev) => toggleCard(prev, id));
  }, []);

  /** The card an event happened in, by its id; nothing outside a card counts. */
  const cardOf = (target: EventTarget | null): number | null => {
    if (!(target instanceof Element)) return null;
    const card = target.closest("article.card");
    if (!(card instanceof HTMLElement)) return null;
    const id = Number(card.dataset.vacancyId);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  /** Text the owner may right-click for its own menu: the note field and friends. */
  const isField = (target: EventTarget | null): boolean =>
    target instanceof Element &&
    target.closest('textarea, select, input:not([type="checkbox"])') !== null;

  /** Parts of a card that keep their own press: links, buttons, the note, the checkbox. */
  const isInteractive = (target: EventTarget | null): boolean =>
    target instanceof Element &&
    target.closest("a, button, textarea, input, select, summary, label.card-select") !== null;

  async function applyBulk(status: VacancySummary["status"]): Promise<void> {
    setBulkBusy(true);
    setBulkError(null);
    const ids = [...selection.ids];
    try {
      const response = await fetch("/api/state", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "status-many", ids, status }),
      });
      if (!response.ok) {
        setBulkError("Не удалось сохранить. Попробуйте ещё раз.");
        return;
      }
      // The picked cards the tab drops say goodbye before the list closes the gap.
      const going = cardsLeaving(rows, tab, ids, status);
      if (going.length > 0) {
        setLeaving(new Set(going));
        await new Promise<void>((resolve) => window.setTimeout(resolve, LEAVE_SETTLE_MS));
      }
      // Remember where the owner is reading before the refresh may scroll the
      // document to the top (vercel/next.js#98323); the feed puts it back.
      rememberScroll(section.current);
      router.refresh();
      setSelection(clearSelection(selection));
    } catch {
      setBulkError("Не удалось сохранить. Попробуйте ещё раз.");
    } finally {
      setLeaving(new Set());
      setBulkBusy(false);
    }
  }

  const loadMore = useCallback(async () => {
    const current = view.current;
    if (current.busy || current.paused || current.rows.length >= current.total) return;

    current.busy = true;
    const generation = current.generation;
    setLoading(true);
    try {
      let offset = current.rows.length;
      const params = listApiParams({ tab, query, filter }, offset, PAGE_SIZE);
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
  }, [tab, query, filter]);

  // The address carries what the viewport needs, not the deepest point ever
  // read: a reload at the top must render one page, not the whole session's
  // scroll. The whole number of pages covering the lowest visible card is
  // written once per change, and the server turns it into rows.
  const syncAddress = useCallback(() => {
    const node = section.current;
    if (node === null) return;
    // Between Next.js's scroll to the top and the restore the viewport sits at
    // the top of a list it is not really reading: writing the depth now would
    // put a shallower `?shown=` into the address for a frame.
    if (isRestoring()) return;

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
    window.history.replaceState(null, "", depthHref({ tab, query, filter }, depth));
  }, [tab, query, filter]);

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
      : `${depthHref({ tab, query, filter }, rows.length + PAGE_SIZE)}#card-${last.id}`;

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
      <section
        ref={section}
        className="cards"
        aria-label="Вакансии"
        onPointerDown={(event) => {
          if (event.button !== 2 || isField(event.target)) return;
          sweeping.current = true;
          const id = cardOf(event.target);
          if (id !== null) {
            hovered.current = id;
            sweepToggle(id);
          }
        }}
        onPointerOver={(event) => {
          if (!sweeping.current) return;
          // A press released outside the window never sends `pointerup` here,
          // so a move without the right button held ends the sweep.
          if (!sweepHeld(event.buttons)) {
            sweeping.current = false;
            hovered.current = null;
            return;
          }
          const id = cardOf(event.target);
          if (id === null) {
            // The pointer is between cards, so the card it leaves may be
            // entered again — after the guard, that must toggle it again.
            hovered.current = null;
            return;
          }
          if (id === hovered.current) return;
          hovered.current = id;
          sweepToggle(id);
        }}
        onClick={(event) => {
          // Shift on the card's free area picks the range, like a file manager.
          if (!event.shiftKey || isInteractive(event.target)) return;
          const id = cardOf(event.target);
          if (id !== null) toggleSelect(id, true);
        }}
        onContextMenu={(event) => {
          // The note field keeps the browser's own menu: «Вставить» lives there.
          if (isField(event.target)) return;
          event.preventDefault();
        }}
      >
        {rows.map((vacancy) => (
          <VacancyCard
            key={vacancy.id}
            vacancy={vacancy}
            now={now}
            tab={tab}
            query={query}
            filter={filter}
            selected={selection.ids.has(vacancy.id)}
            onToggleSelect={toggleSelect}
            leaving={leaving.has(vacancy.id)}
          />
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

      {selection.ids.size === 0 ? null : (
        <BulkBar
          count={selection.ids.size}
          busy={bulkBusy}
          error={bulkError}
          onApply={(status) => void applyBulk(status)}
          onClear={() => setSelection(clearSelection(selection))}
        />
      )}
    </>
  );
}
