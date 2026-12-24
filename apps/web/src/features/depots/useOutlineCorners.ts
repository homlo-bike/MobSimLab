import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { tNow } from "../../i18n/i18n";
import type { LonLat } from "../street-lines/types";
import { draftGeoJson, setDepotData } from "./mapLayers";
import { edgeMidpoints, MIN_CORNERS } from "./model";

/** The outline's colour on the map (mapLayers, the depot outline). */
const OUTLINE = "#334155";
/** The picked corner's colour (mapLayers, the draft and the picked slot). */
const PICKED = "#b45309";

/** A change to one corner of the outline. */
export type CornerEdit =
  | { kind: "move"; i: number; to: LonLat }
  | { kind: "add"; i: number; to: LonLat }
  | { kind: "remove"; i: number };

/** Purpose: a round handle on the map, read out as a button (a corner, or a + to add one). */
function handle(label: string, size: number, picked: boolean, plus: boolean): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("role", "button");
  el.setAttribute("tabindex", "0");
  el.setAttribute("aria-label", label);
  el.title = label;
  if (!plus) el.setAttribute("aria-pressed", String(picked));
  el.className = "depot-corner";
  Object.assign(el.style, {
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "50%",
    boxSizing: "border-box",
    background: picked ? PICKED : "#fff",
    border: `2px solid ${picked ? "#fff" : plus ? "#64748b" : OUTLINE}`,
    boxShadow: "0 0 0 1px rgba(15,23,42,.35)",
    opacity: plus ? "0.85" : "1",
    cursor: "grab",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "#334155",
    font: "700 11px/1 system-ui, sans-serif",
    touchAction: "none",
  });
  if (plus) el.textContent = "+";
  return el;
}

/**
 * Purpose: the corners of a depot's outline as handles on the map, to edit it without drawing it again: drag a
 * corner to move it, drag or click a + in the middle of an edge to add a corner there, and double-click a corner
 * (or pick it and press Delete) to remove it, down to three. A corner picked with a click or the keyboard can also be
 * moved by clicking the map where it goes (the editor's map click), so no dragging is needed.
 * Inputs: the map, the outline (none: no handles), the picked corner, and what a pick or an edit does.
 * Side effects: adds the handles to the map, and draws the outline being dragged in the depot draft layer.
 */
export function useOutlineCorners({
  map,
  ring,
  picked,
  onPick,
  onEdit,
}: {
  map: MapLibreMap | null;
  ring: LonLat[] | null;
  picked: number | null;
  onPick: (i: number | null) => void;
  onEdit: (e: CornerEdit) => void;
}) {
  // The latest callbacks, so the handles are made again only when the outline or the pick changes.
  const latest = useRef({ onPick, onEdit });
  latest.current = { onPick, onEdit };
  // The handle to give keyboard focus to once the handles are made again ("c2": corner 3, "m0": the first +), so
  // a pick, an add or a removal made with the keyboard does not drop focus to the page (WCAG 2.4.3).
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (!map || !ring || ring.length < MIN_CORNERS) return;
    const markers: Marker[] = [];
    const els: HTMLElement[] = [];
    const preview = (r: LonLat[] | null) => setDepotData(map, "draft", draftGeoJson(r ? [...r, r[0]!] : []));
    const removable = ring.length > MIN_CORNERS;
    ring.forEach((p, i) => {
      const el = handle(tNow("depot.corner", { n: i + 1 }), 24, picked === i, false);
      el.dataset.handle = `c${i}`;
      // A click on a handle is not a click on the map (which would pick or move something else).
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        latest.current.onPick(picked === i ? null : i);
      });
      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (removable) latest.current.onEdit({ kind: "remove", i });
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          refocus.current = `c${i}`;
          latest.current.onPick(picked === i ? null : i);
        } else if ((e.key === "Delete" || e.key === "Backspace") && removable) {
          e.preventDefault();
          e.stopPropagation();
          refocus.current = `c${Math.min(i, ring.length - 2)}`;
          latest.current.onEdit({ kind: "remove", i });
        }
      });
      els.push(el);
      const m = new Marker({ element: el, draggable: true }).setLngLat(p).addTo(map);
      m.on("drag", () => {
        const q = m.getLngLat();
        preview(ring.map((x, k) => (k === i ? [q.lng, q.lat] : x)));
      });
      m.on("dragend", () => {
        const q = m.getLngLat();
        preview(null);
        latest.current.onEdit({ kind: "move", i, to: [q.lng, q.lat] });
      });
      markers.push(m);
    });
    edgeMidpoints(ring).forEach((p, i) => {
      const el = handle(tNow("depot.addCorner"), 22, false, true);
      el.dataset.handle = `m${i}`;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        latest.current.onEdit({ kind: "add", i, to: p });
      });
      el.addEventListener("dblclick", (e) => e.stopPropagation());
      el.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        // The new corner comes after corner i + 1, and is picked.
        refocus.current = `c${i + 1}`;
        latest.current.onEdit({ kind: "add", i, to: p });
      });
      els.push(el);
      const m = new Marker({ element: el, draggable: true }).setLngLat(p).addTo(map);
      m.on("drag", () => {
        const q = m.getLngLat();
        preview([...ring.slice(0, i + 1), [q.lng, q.lat], ...ring.slice(i + 1)]);
      });
      m.on("dragend", () => {
        const q = m.getLngLat();
        preview(null);
        latest.current.onEdit({ kind: "add", i, to: [q.lng, q.lat] });
      });
      markers.push(m);
    });
    if (refocus.current) {
      els.find((el) => el.dataset.handle === refocus.current)?.focus();
      refocus.current = null;
    }
    return () => {
      // A handle with focus now gets it back on the handles made next (when no key press said which one).
      const focused = els.find((el) => el === document.activeElement);
      if (focused && !refocus.current) refocus.current = focused.dataset.handle ?? null;
      markers.forEach((m) => m.remove());
      preview(null);
    };
  }, [map, ring, picked]);
}
