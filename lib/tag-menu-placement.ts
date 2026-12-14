/**
 * Which way the tag menu opens and how tall it may be. The rules live here free
 * of DOM and React so `TagMenu` only measures two rectangles and follows the
 * answer: the menu opens under the tag block when it fits, flips above it near
 * the bottom of the window, and is capped to the room it has when it fits on
 * neither side (scrolling inside).
 */
export interface TagMenuRects {
  /** Viewport px of the tag block's top edge. */
  anchorTop: number;
  /** Viewport px of the tag block's bottom edge. */
  anchorBottom: number;
  /** Viewport px of the rendered menu's top edge while it sits downward. */
  menuTop: number;
  /** The rendered menu's height, already capped by the stylesheet. */
  menuHeight: number;
  /** Current viewport height. */
  viewportHeight: number;
}

export interface TagMenuPlacement {
  side: "down" | "up";
  /** An inline ceiling in px, or null when the stylesheet's own cap is enough. */
  maxHeight: number | null;
}

/** A little breathing room between the menu and the window edge. */
export const TAG_MENU_EDGE_MARGIN_PX = 8;

/** A menu never shrinks below this, or there would be nothing readable left. */
export const TAG_MENU_MIN_HEIGHT_PX = 96;

/**
 * The side and height cap for a menu that was just rendered downward. The gap
 * between the block and the menu is measured from the two rectangles, so a
 * larger text scale moves the anchor without anything to hardcode.
 */
export function placeTagMenu(rects: TagMenuRects): TagMenuPlacement {
  const gap = Math.max(0, rects.menuTop - rects.anchorBottom);
  const below = rects.viewportHeight - rects.anchorBottom - gap - TAG_MENU_EDGE_MARGIN_PX;
  const above = rects.anchorTop - gap - TAG_MENU_EDGE_MARGIN_PX;

  if (rects.menuHeight <= below) return { side: "down", maxHeight: null };
  if (rects.menuHeight <= above) return { side: "up", maxHeight: null };

  const side = below > above ? "down" : "up";
  const room = side === "down" ? below : above;
  return { side, maxHeight: Math.max(room, TAG_MENU_MIN_HEIGHT_PX) };
}
