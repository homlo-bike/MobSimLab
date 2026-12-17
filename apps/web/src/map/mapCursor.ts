import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useId } from "react";

/**
 * The map's pointer. Several parts of the app want a say in it at once (an editor's tool, a hover over something
 * clickable, a one-off pick such as dropping a comment pin), and each used to write the canvas's cursor itself, so
 * the last to write won: a hover that went back to the grab hand undid the pin's pointer. Here each part says what
 * it wants and the map shows the strongest wish: a pick over a hover over a tool; between equals, the latest.
 */
export type CursorLevel = "tool" | "hover" | "pick";

const RANK: Record<CursorLevel, number> = { tool: 1, hover: 2, pick: 3 };

interface Wish {
  cursor: string;
  rank: number;
  seq: number;
}
interface Wishes {
  all: Map<string, Wish>;
  seq: number;
}
const byMap = new WeakMap<object, Wishes>();

/** Purpose: a small icon as a CSS cursor, with the point it clicks at and a standard pointer where icons fail. */
function iconCursor(svg: string, x: number, y: number, fallback: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, ${fallback}`;
}

const DARK = "#111827";
const LIGHT = "#ffffff";

/** The pointers of the map tools. */
export const MAP_CURSOR = {
  /** Drops a point: a comment pin, a station, a stop, a pier, a picked place. Clicks at the pin's tip. */
  pin: iconCursor(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M12 23s-7-7.6-7-13a7 7 0 0 1 14 0c0 5.4-7 13-7 13z" fill="${DARK}" stroke="${LIGHT}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.6" fill="${LIGHT}"/></svg>`,
    12,
    23,
    "crosshair",
  ),
  /** Draws a line or a shape: a track, an outline, a zone. Clicks at the pencil's tip. */
  draw: iconCursor(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M2 22l1.6-6.2L16.4 3a2.3 2.3 0 0 1 3.2 0l1.4 1.4a2.3 2.3 0 0 1 0 3.2L8.2 20.4z" fill="${DARK}" stroke="${LIGHT}" stroke-width="1.6" stroke-linejoin="round"/><path d="M14.5 5l4.5 4.5" stroke="${LIGHT}" stroke-width="1.4"/></svg>`,
    2,
    22,
    "crosshair",
  ),
  /** Splits a track. Clicks where the blades meet. */
  split: iconCursor(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke="${LIGHT}" stroke-width="4" stroke-linecap="round"><path d="M12 12L21 3M12 12L21 21M12 12L9.5 9.5M12 12L9.5 14.5"/></g><g fill="none" stroke="${DARK}" stroke-width="2" stroke-linecap="round"><path d="M12 12L21 3M12 12L21 21M12 12L9.5 9.5M12 12L9.5 14.5"/></g><circle cx="6" cy="7" r="3.4" fill="none" stroke="${LIGHT}" stroke-width="4"/><circle cx="6" cy="17" r="3.4" fill="none" stroke="${LIGHT}" stroke-width="4"/><circle cx="6" cy="7" r="3.4" fill="${LIGHT}" stroke="${DARK}" stroke-width="2"/><circle cx="6" cy="17" r="3.4" fill="${LIGHT}" stroke="${DARK}" stroke-width="2"/></svg>`,
    12,
    12,
    "crosshair",
  ),
  /** Places on a track exactly, or picks something already on the map. */
  aim: "crosshair",
  /** Moves what was picked. */
  move: "move",
  /** Copies what was picked. */
  copy: "copy",
  /** Over something a click opens or picks. */
  pointer: "pointer",
} as const;

function apply(map: MapLibreMap, w: Wishes) {
  const canvas = map.getCanvas?.();
  if (!canvas) return;
  let best: Wish | null = null;
  for (const x of w.all.values())
    if (!best || x.rank > best.rank || (x.rank === best.rank && x.seq > best.seq)) best = x;
  canvas.style.cursor = best?.cursor ?? "";
}

/**
 * Purpose: say which pointer one part of the app wants on the map, or (null) that it wants none any more.
 * Inputs: the map, who asks (one key per part), how strong the wish is, the CSS cursor.
 * Side effects: sets the map canvas's cursor to the strongest wish; none left, the map's own (the grab hand).
 */
export function setMapCursor(map: MapLibreMap, owner: string, level: CursorLevel, cursor: string | null) {
  let w = byMap.get(map);
  if (!w) {
    w = { all: new Map(), seq: 0 };
    byMap.set(map, w);
  }
  if (cursor) {
    const was = w.all.get(owner);
    const rank = RANK[level];
    w.all.set(owner, { cursor, rank, seq: was && was.rank === rank ? was.seq : ++w.seq });
  } else w.all.delete(owner);
  apply(map, w);
}

/**
 * Purpose: the pointer a component wants on the map while mounted (null: none).
 * Side effects: as setMapCursor; the wish goes when the component does.
 */
export function useMapCursor(map: MapLibreMap | null | undefined, level: CursorLevel, cursor: string | null) {
  const owner = useId();
  useEffect(() => {
    if (!map) return;
    setMapCursor(map, owner, level, cursor);
    return () => setMapCursor(map, owner, level, null);
  }, [map, owner, level, cursor]);
}

/** Purpose: a key for the imperative setMapCursor calls of a component (its hover), the same on every render. */
export const useCursorOwner = useId;
