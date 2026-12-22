import type { Map as MapLibreMap } from "maplibre-gl";
import { tNow } from "../../i18n/i18n";
import { HIT_LAYERS } from "./mapLayers";
import { COLORS } from "./modes";
import type { Network, RailView } from "./types";

/**
 * Purpose: the station under a map click: a drawn station feature, else the station whose centre is
 * nearest within 30 px. Output: the station id, or `null`.
 */
export function stationAt(
  map: MapLibreMap,
  pt: { x: number; y: number },
  doc: Network,
  view: RailView | null,
) {
  const box: [[number, number], [number, number]] = [
    [pt.x - 6, pt.y - 6],
    [pt.x + 6, pt.y + 6],
  ];
  const layers = HIT_LAYERS.filter((l) => map.getLayer(l));
  const hit = map
    .queryRenderedFeatures(box, { layers })
    .map((h) => Number(h.properties?.ref))
    .find((r) => doc.stations.some((s) => s.id === r));
  if (hit) return hit;
  let best: { id: number; d: number } | null = null;
  for (const sv of view?.stations ?? []) {
    const p = map.project(sv.lonlat);
    const d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (d <= 30 && (!best || d < best.d)) best = { id: sv.id, d };
  }
  return best?.id ?? null;
}

/** Purpose: DOM element for an edit handle. */
/** The fill of the track point picked for editing. */
const SELECTED_POINT = "#f59e0b";

/** Station grips: rotation, bend and the two end shapes, each with its own symbol (curved stations mockup). */
const STATION_GRIPS = new Set(["rotate", "bend", "end_taper", "end_parallel"]);

/** Purpose: the symbol inside a station grip, as SVG markup (white on the accent, or accent on white). */
function gripSymbol(kind: string): string {
  if (kind === "bend")
    return `<path d="M-6 4 Q0 -8 6 4" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
  const c = COLORS.accent;
  if (kind === "end_parallel")
    return `<path d="M-6 -3.5 H6 M-6 3.5 H6" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`;
  // Tapered: the tracks close up towards the outside of the station (+x points out of this end).
  return `<path d="M-6 -5 L6 -1.2 M-6 5 L6 1.2" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`;
}

/**
 * Purpose: DOM element for a station grip: a 44 px touch target (UI standard) round a small symbol that
 * grows under the pointer, and a label shown while it is dragged. `angle` turns the symbol with the
 * station (degrees, screen, clockwise), so the end symbols point out of their end.
 */
export function stationGripElement(kind: string, angle = 0): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("role", "button");
  el.dataset.grip = kind;
  const label =
    kind === "rotate"
      ? tNow("rail.handle.rotate")
      : kind === "bend"
        ? tNow("rail.handle.bend")
        : kind === "end_taper"
          ? tNow("rail.handle.endTaper")
          : tNow("rail.handle.endParallel");
  const hint =
    kind === "rotate"
      ? tNow("rail.handle.rotateHint")
      : kind === "bend"
        ? tNow("rail.handle.bendHint")
        : kind === "end_taper"
          ? tNow("rail.handle.endTaperHint")
          : tNow("rail.handle.endParallelHint");
  el.setAttribute("aria-label", label);
  el.title = `${label}: ${hint}`;
  Object.assign(el.style, {
    width: "44px",
    height: "44px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "grab",
    touchAction: "none",
    // No position here: MapLibre places the marker with its own absolute position, and an inline one stacks the
    // grips in the page flow, away from their points.
  });
  const sym = document.createElement("div");
  sym.className = "grip-symbol";
  Object.assign(sym.style, { transition: "transform 80ms", pointerEvents: "none", display: "flex" });
  if (kind === "rotate") {
    Object.assign(sym.style, {
      width: "14px",
      height: "14px",
      boxSizing: "border-box",
      borderRadius: "50%",
      background: COLORS.accent,
      border: "2px solid #ffffff",
      boxShadow: "0 1px 3px rgba(0,0,0,.45)",
    });
  } else {
    const filled = kind === "bend";
    Object.assign(sym.style, {
      width: "24px",
      height: "24px",
      boxSizing: "border-box",
      borderRadius: "6px",
      background: filled ? COLORS.accent : "#ffffff",
      border: `2px solid ${filled ? "#ffffff" : COLORS.accent}`,
      boxShadow: "0 1px 3px rgba(0,0,0,.45)",
      alignItems: "center",
      justifyContent: "center",
    });
    sym.innerHTML = `<svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden="true" style="transform:rotate(${angle}deg)">${gripSymbol(kind)}</svg>`;
  }
  el.appendChild(sym);
  const tag = document.createElement("div");
  tag.className = "grip-label";
  Object.assign(tag.style, {
    position: "absolute",
    top: "44px",
    left: "50%",
    transform: "translateX(-50%)",
    whiteSpace: "nowrap",
    font: "600 12px system-ui, sans-serif",
    padding: "2px 8px",
    borderRadius: "999px",
    border: "1px solid #d5d9d0",
    background: "#ffffff",
    color: "#1b2125",
    pointerEvents: "none",
    display: "none",
  });
  el.appendChild(tag);
  el.addEventListener("pointerenter", () => (sym.style.transform = "scale(1.25)"));
  el.addEventListener("pointerleave", () => (sym.style.transform = ""));
  return el;
}

/**
 * Purpose: show or hide a station grip's drag label. A warning label is amber with a warning sign, so it is
 * not told by colour alone. Inputs: the grip element, the text (null hides it), whether it warns.
 */
export function setGripLabel(el: HTMLElement, text: string | null, warn = false) {
  const tag = el.querySelector<HTMLElement>(".grip-label");
  const sym = el.querySelector<HTMLElement>(".grip-symbol");
  if (!tag) return;
  tag.style.display = text ? "block" : "none";
  tag.textContent = text ? (warn ? `⚠ ${text}` : text) : "";
  // Darker amber on the pale chip: 5.3:1 (the lighter warning amber is 3.3:1, below WCAG AA for text).
  tag.style.background = warn ? "#fbeccf" : "#ffffff";
  tag.style.color = warn ? "#8a5600" : "#1b2125";
  tag.style.borderColor = warn ? COLORS.warn : "#d5d9d0";
  if (sym) sym.style.outline = warn ? `3px solid ${COLORS.warn}` : "";
}

/** Purpose: switch an end grip between its parallel and tapered symbol, label and hint when its end changes. */
/** How far the shape grips stand out from their point on the map, px, so they stay clear of a small station. */
export const GRIP_PUSH_PX = 22;

/**
 * Purpose: the screen offset of a shape grip, out from the station: ahead of its end for an end grip, to the
 * station's right for the bend grip. Input: the kind, the symbol's screen angle (degrees, clockwise from
 * right). Output: [dx, dy] px.
 */
export function gripOffset(kind: string, angleDeg: number): [number, number] {
  const a = ((kind === "bend" ? angleDeg + 90 : angleDeg) * Math.PI) / 180;
  return [Math.round(Math.cos(a) * GRIP_PUSH_PX), Math.round(Math.sin(a) * GRIP_PUSH_PX)];
}

/** Purpose: turn a shape grip's symbol to a new screen angle (degrees, clockwise from right). */
export function setGripAngle(el: HTMLElement, angleDeg: number) {
  const svg = el.querySelector("svg");
  if (svg) svg.style.transform = `rotate(${angleDeg}deg)`;
}

export function setGripKind(el: HTMLElement, kind: string) {
  if (el.dataset.grip === kind) return;
  const fresh = stationGripElement(kind);
  const svg = el.querySelector("svg");
  const angle = svg?.style.transform ?? "";
  el.dataset.grip = kind;
  el.setAttribute("aria-label", fresh.getAttribute("aria-label") ?? "");
  el.title = fresh.title;
  const sym = el.querySelector(".grip-symbol");
  const next = fresh.querySelector(".grip-symbol");
  if (sym && next) {
    sym.innerHTML = next.innerHTML;
    const s2 = sym.querySelector("svg");
    if (s2) s2.style.transform = angle;
  }
}

export function handleElement(kind: string, selected: boolean): HTMLElement {
  if (STATION_GRIPS.has(kind)) return stationGripElement(kind);
  const el = document.createElement("div");
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", tNow("rail.handle.track", { kind: kind.replace("_", " ") }));
  const lead = kind === "lead_start" || kind === "lead_end";
  // The point picked for editing is filled and larger, so it reads as the one the panel edits (Homlo).
  Object.assign(el.style, {
    width: selected ? "17px" : "13px",
    height: selected ? "17px" : "13px",
    boxSizing: "border-box",
    borderRadius: lead ? "3px" : "50%",
    background: selected ? SELECTED_POINT : "#ffffff",
    border: `2px solid ${selected ? "#ffffff" : COLORS.accent}`,
    boxShadow: selected
      ? `0 0 0 2px ${SELECTED_POINT}, 0 1px 4px rgba(0,0,0,.45)`
      : "0 1px 3px rgba(0,0,0,.35)",
    cursor: "grab",
  });
  if (selected) el.dataset.selected = "true";
  el.title = lead ? tNow("rail.handle.leadHint") : tNow("rail.handle.moveHint");
  return el;
}

/** Purpose: DOM element for a station name. */
export function labelElement(name: string): HTMLElement {
  const el = document.createElement("div");
  el.textContent = name;
  Object.assign(el.style, {
    pointerEvents: "none",
    whiteSpace: "nowrap",
    color: "var(--map-label, #1f2937)",
    font: "600 12px system-ui, sans-serif",
    // On a dark basemap the name is light on a dark halo (MapView, index.css `.map-dark`).
    textShadow: "0 0 3px var(--map-halo, #fff), 0 0 3px var(--map-halo, #fff), 0 0 3px var(--map-halo, #fff)",
  });
  return el;
}
