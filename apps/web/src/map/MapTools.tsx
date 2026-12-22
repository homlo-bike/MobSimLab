// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

/** The element under the zoom and north buttons that holds the tools' buttons, per map (MapView makes it). */
const hosts = new WeakMap<MapLibreMap, HTMLElement>();

/** Purpose: record the element under a map's zoom and north buttons where tool buttons go (MapView). */
export function setToolHost(map: MapLibreMap, el: HTMLElement | null): void {
  if (el) hosts.set(map, el);
  else hosts.delete(map);
}

/** Purpose: the element under a map's zoom and north buttons where tool buttons go, or null. */
export function toolHostOf(map: MapLibreMap | null | undefined): HTMLElement | null {
  return (map && hosts.get(map)) || null;
}

/**
 * Purpose: a cluster of icon buttons under the map's +, − and north buttons, drawn like them (one group per tool
 * or mode). Each button's name shows when the pointer rests on it for two seconds, or a finger holds it.
 * Inputs: the map, a name for the group (read out), and the buttons (`MapToolButton`).
 * Outputs: the group, rendered into the map's tool area (in place when the map has none, as in a map made
 * without MapView); nothing while the map is not there.
 */
export function MapToolGroup({
  map,
  label,
  order = 0,
  children,
}: {
  map: MapLibreMap | null | undefined;
  label: string;
  /** Where the group stands among the others, top first (the order they open in does not matter). */
  order?: number;
  children: ReactNode;
}) {
  if (!map) return null;
  const host = toolHostOf(map);
  const group = (
    <div
      role="toolbar"
      aria-label={label}
      style={{ order }}
      className="maplibregl-ctrl maplibregl-ctrl-group map-tool-group"
    >
      {children}
    </div>
  );
  return host ? createPortal(group, host) : group;
}

/** Phones: the tools' buttons sit in rows along the top of the map, and a button's name shows under it. */
const ROWS = "(max-width: 767px)";

/**
 * Purpose: where a tool button's name shows on the page: beside the button to the left, or under it on phones.
 * The name is placed on the page (index.css, .map-tool-label) so the tools' column can scroll without cutting
 * it off. Inputs: the button's box on the page. Outputs: the name's position.
 */
export function labelPlace(box: {
  top: number;
  bottom: number;
  left: number;
  height: number;
  width: number;
}) {
  if (window.matchMedia?.(ROWS).matches) return { top: box.bottom + 6, left: box.left + box.width / 2 };
  return { top: box.top + box.height / 2, right: document.documentElement.clientWidth - box.left + 8 };
}

/** How long the pointer rests on a button before its name shows, ms. */
export const HOVER_LABEL_MS = 2000;
/** How long a finger holds a button to show its name instead of pressing it, ms. */
export const HOLD_LABEL_MS = 500;
/** How long a name shown by holding stays after the finger lifts, ms. */
const HOLD_SHOWN_MS = 1500;

/**
 * Purpose: one icon button of a map tool cluster: its name shows beside it after the mouse rests on it for two
 * seconds, at once on keyboard focus, or while a finger holds it (a hold does not press it), and is read out;
 * pressed while its tool is in use. A disabled button's label says why.
 * Inputs: name, icon (an SVG path in a 24×24 box, or a node), whether pressed or disabled, a keyboard shortcut
 * shown with the name, and what a click does.
 */
export function MapToolButton({
  label,
  icon,
  pressed,
  disabled,
  disabledLabel,
  shortcut,
  onClick,
  testId,
}: {
  label: string;
  icon: string | ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  /** What the label says while the button is disabled: why, in key words. */
  disabledLabel?: string;
  shortcut?: string;
  onClick: () => void;
  testId?: string;
}) {
  const name = disabled && disabledLabel ? disabledLabel : shortcut ? `${label} (${shortcut})` : label;
  // Where the name shows, on the page: null while it is hidden.
  const [shownAt, setShownAt] = useState<CSSProperties | null>(null);
  const shown = shownAt !== null;
  const item = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const tipId = useId();
  const later = (ms: number, f: () => void) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(f, ms);
  };
  const show = () => {
    if (item.current) setShownAt(labelPlace(item.current.getBoundingClientRect()));
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setShownAt(null);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // The name is placed on the page, not in the scrolling column, so it follows the button when the column (or
  // the page) scrolls, and is hidden while the button is out of sight (a button reached with Tab scrolls into
  // sight after its name shows). Other scrolling, such as the message console moving to its newest line, leaves
  // it alone.
  useEffect(() => {
    if (!shown) return;
    const follow = (e: Event) => {
      const el = item.current;
      if (!el) return;
      if (e.type === "scroll" && e.target instanceof Node && !e.target.contains(el)) return;
      const box = el.getBoundingClientRect();
      const column = el.closest(".map-tools")?.getBoundingClientRect();
      const away = column && (box.bottom <= column.top || box.top >= column.bottom);
      setShownAt({ ...labelPlace(box), ...(away ? { visibility: "hidden" } : {}) });
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [shown]);
  const touch = (e: PointerEvent) => e.pointerType !== "mouse";
  return (
    // The wrapper hears the pointer over a disabled button too, so its name shows there as well.
    <span
      ref={item}
      className="map-tool-item"
      onPointerEnter={(e) => {
        if (!touch(e)) later(HOVER_LABEL_MS, show);
      }}
      onPointerLeave={(e) => {
        if (!touch(e)) hide();
      }}
      onPointerDown={(e) => {
        if (!touch(e)) return hide();
        held.current = false;
        later(HOLD_LABEL_MS, () => {
          held.current = true;
          show();
        });
      }}
      onPointerUp={(e) => {
        if (!touch(e)) return;
        if (held.current) later(HOLD_SHOWN_MS, () => setShownAt(null));
        else hide();
      }}
      onPointerCancel={hide}
      // A long press would open the browser's own menu on phones.
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        aria-label={label}
        {...(shown ? { "aria-describedby": tipId } : {})}
        {...(pressed !== undefined ? { "aria-pressed": pressed } : {})}
        disabled={disabled}
        data-testid={testId}
        // The keyboard shows the name at once.
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) show();
        }}
        onBlur={hide}
        onClick={() => {
          // A hold showed the name: it does not press the button.
          if (held.current) {
            held.current = false;
            return;
          }
          hide();
          onClick();
        }}
        className={`flex! items-center justify-center ${pressed ? "bg-blue-50! text-blue-700" : "text-slate-700"} disabled:opacity-40`}
      >
        {typeof icon === "string" ? (
          <svg
            viewBox="0 0 24 24"
            width={17}
            height={17}
            className="fill-none stroke-current stroke-2"
            aria-hidden="true"
          >
            <path d={icon} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          icon
        )}
      </button>
      {/* On the page itself: MapLibre gives each map control a transform, which would place the name against
          the button's cluster, and the scrolling column would cut it off. */}
      {shown &&
        createPortal(
          <span id={tipId} role="tooltip" className="map-tool-label" style={shownAt}>
            {name}
          </span>,
          document.body,
        )}
    </span>
  );
}
