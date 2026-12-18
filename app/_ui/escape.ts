/**
 * The phone drawer closes on Escape only when no modal `<dialog>` owns the key:
 * the tag confirmation opened from settings must not also close the drawer.
 */
export function closesDrawerOnEscape(key: string, openDialogs: number): boolean {
  return key === "Escape" && openDialogs === 0;
}
