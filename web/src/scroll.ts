/**
 * The address a scroll place belongs to: one screen with its tab, search and
 * tag filter, without the endless scroll's `shown` depth (the feed rewrites
 * that without telling the router, and returning to a screen sinks it anyway).
 */
export function scrollAddress(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete("shown");
  const query = params.toString();
  return query === "" ? pathname : `${pathname}?${query}`;
}

/**
 * Whether a route change should jump to the top of the page. A forward
 * navigation opens a new screen or a new list from the top; a back/forward
 * move keeps the place the browser restores, and the first mount changes
 * nothing (a reload keeps its restored scroll).
 */
export function shouldResetScroll(
  previousKey: string | null,
  nextKey: string,
  navigationType: string,
): boolean {
  if (previousKey === null) return false;
  return previousKey !== nextKey && navigationType !== "POP";
}
