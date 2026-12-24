import { Marker, type Map as MapLibreMap, type MapMouseEvent } from "maplibre-gl";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef } from "react";
import { tNow } from "../../i18n/i18n";
import { MAP_CURSOR, setMapCursor, useMapCursor } from "../../map/mapCursor";
import { byTouch, hitBox, type MapPress, onMapPress } from "../../map/mapPress";
import { STOP_RULES } from "../../map/stopRules";
import { useZoomAtLeast } from "../../map/useZoomAtLeast";
import { typingKey } from "../../shell/typing";
import type { ConsoleKind } from "../../shell/messageConsole";
import type { FitProblem } from "../depots/model";
import type { SavedDepot } from "../depots/types";
import { snappedOr } from "../other-projects/snap";
import { HIT_LAYER, OTHERS_HIT_LAYER } from "./mapLayers";
import { depotElement, pointElement } from "./markers";
import { DEPOT_HIT_LAYER } from "./streetEditorDefaults";
import type { Tool } from "./ToolPalette";
import type { LineView, LonLat, StreetEngine, VehicleProfile } from "./types";
import { depotProblem, type RunOnEngine } from "./useStreetDepots";

/**
 * Purpose: what the planner does on the map in the street line editor: clicks add or insert a point, place the
 * depot gate, pick one of the project's depots or open another line; a press on the line with Select pulls a new
 * via point out of it; lines that can be clicked show a pointer; the points and the depot gate are markers that
 * can be dragged; and V, P, D, Delete and Escape on the keyboard. Inputs: the map, the engine, the editor's `run`
 * and the state the editor holds. Side effects: registers map, marker and keyboard handlers while mounted, and
 * sets the map's pointer.
 */
export function useStreetPicking({
  map,
  engine,
  latest,
  run,
  setNote,
  hoverOwner,
  tool,
  setTool,
  pickTool,
  view,
  selected,
  setSelected,
  color,
  depots,
  profile,
  vehicle,
  depotId,
  setDepotId,
  setDepotAuto,
  onPickLine,
  toStop,
}: {
  map: MapLibreMap | null;
  engine: RefObject<StreetEngine | null>;
  /** The tool, the view and the selection as of the last render, for handlers registered once. */
  latest: RefObject<{ tool: Tool; view: LineView; selected: number | null }>;
  run: RunOnEngine;
  setNote: (text: string | null, kind?: ConsoleKind) => void;
  /** The editor's owner of the hover pointer (useCursorOwner). */
  hoverOwner: string;
  tool: Tool;
  setTool: Dispatch<SetStateAction<Tool>>;
  pickTool: (t: Tool) => void;
  view: LineView;
  selected: number | null;
  setSelected: Dispatch<SetStateAction<number | null>>;
  color: string;
  depots: readonly SavedDepot[];
  profile: VehicleProfile | null;
  vehicle: string | null;
  depotId: string | null;
  setDepotId: Dispatch<SetStateAction<string | null>>;
  setDepotAuto: Dispatch<SetStateAction<boolean>>;
  onPickLine: ((id: string) => void) | undefined;
  /** Makes a point a stop, named as a via point that becomes a stop is (Add stop). */
  toStop: RefObject<((id: number) => void) | null>;
}): void {
  // The depots and whether the line's vehicle fits each, for map clicks handled by a listener registered once.
  const depotLookup = {
    find: (id: string) => depots.find((d) => d.id === id),
    fit: (d: SavedDepot): FitProblem => depotProblem(d, profile, vehicle),
  };
  const latestDepots = useRef(depotLookup);
  latestDepots.current = depotLookup;

  const pickLine = useRef(onPickLine);
  pickLine.current = onPickLine;

  // Map clicks: add or insert a point, place the depot, or clear the selection.
  useEffect(() => {
    if (!map) return;
    const onClick = (ev: MapMouseEvent) => {
      const { tool: t, view: v } = latest.current;
      if (!engine.current) return;
      const at: LonLat = [ev.lngLat.lng, ev.lngLat.lat];
      // A click on one of the project's depots (with the select or add tool) makes it the line's depot, when the
      // line's vehicle fits it.
      if ((t === "select" || t === "add" || t === "stop") && map.getLayer(DEPOT_HIT_LAYER)) {
        const { x, y } = ev.point;
        const hit = map.queryRenderedFeatures(
          [
            [x - 2, y - 2],
            [x + 2, y + 2],
          ],
          { layers: [DEPOT_HIT_LAYER] },
        )[0]?.properties?.depot;
        const d = typeof hit === "string" ? latestDepots.current.find(hit) : undefined;
        if (d) {
          const problem = latestDepots.current.fit(d);
          if (problem) setNote(`${d.name}: ${tNow(problem)}`, "warning");
          else {
            setDepotAuto(false);
            setDepotId(d.id);
            setNote(`${tNow("depot.line.depot")}: ${d.name}`);
          }
          return;
        }
      }
      if (t === "depot") {
        // A depot gate placed on the map is the line's own depot, in place of a shared one.
        setDepotAuto(false);
        setDepotId(null);
        run((e) => e.setDepot(at));
        setTool("select");
      } else if (t === "add" || t === "stop") {
        const box = hitBox(ev, 6);
        const hits = map.getLayer(HIT_LAYER) ? map.queryRenderedFeatures(box, { layers: [HIT_LAYER] }) : [];
        const hit = hits[0]?.properties?.index;
        const seq = hit === undefined ? v.points.length : Number(hit) + 1;
        // Close to a stop or station of another project shown on the map: onto it.
        const placed = snappedOr(map, at);
        let added: number | undefined;
        run((e) => {
          const nv = e.insertPoint(seq, placed, "via");
          added = nv.points[seq]?.id;
          return nv;
        });
        // Add stop: the point becomes a stop at once, joining a stop nearby or named after what is around it.
        // After the render that shows it, as naming reads the line from the editor's latest view.
        const id = added;
        if (t === "stop" && id !== undefined) window.setTimeout(() => toStop.current?.(id), 0);
      } else if (t === "select") {
        // Another line under the click: edit that one.
        const box = hitBox(ev, 4);
        const other = map.getLayer(OTHERS_HIT_LAYER)
          ? map.queryRenderedFeatures(box, { layers: [OTHERS_HIT_LAYER] })[0]?.properties?.line
          : null;
        if (typeof other === "string" && pickLine.current) pickLine.current(other);
        else setSelected(null);
      }
    };
    // Select: press on the line and drag to pull a new via point out of it (the map does not pan meanwhile), with
    // a mouse or a finger.
    let pull: { seq: number; x: number; y: number; touch: boolean } | null = null;
    const onDown = (ev: MapPress) => {
      if (latest.current.tool !== "select" || !map.getLayer(HIT_LAYER)) return;
      // A press on a point's marker drags that point. Every point sits on the line, so without this the release
      // would also pull a new via point out of the leg under it (or out of a leg on the other carriageway).
      const target = ev.originalEvent?.target;
      if (target instanceof Element && target.closest(".maplibregl-marker")) return;
      const hit = map.queryRenderedFeatures(hitBox(ev, 3), { layers: [HIT_LAYER] })[0]?.properties?.index;
      if (hit === undefined) return;
      const touch = byTouch(ev);
      pull = { seq: Number(hit) + 1, x: ev.point.x, y: ev.point.y, touch };
      map.dragPan.disable();
      // A finger's pan has already been offered the press: this keeps it from starting.
      if (touch) ev.preventDefault();
    };
    const endPull = () => {
      pull = null;
      map.dragPan.enable();
    };
    const onUp = (ev: MapPress) => {
      if (!pull) return;
      const p = pull;
      endPull();
      // A finger wobbles more than a mouse: a shorter move than this is a tap, which selects as a click does.
      if (Math.hypot(ev.point.x - p.x, ev.point.y - p.y) < (p.touch ? 10 : 5)) return;
      run((e) => e.insertPoint(p.seq, [ev.lngLat.lng, ev.lngLat.lat], "via"));
    };
    // Lines that can be clicked or pulled show a pointer.
    const onHover = (ev: MapMouseEvent) => {
      if (pull) return;
      if (latest.current.tool !== "select") return setMapCursor(map, hoverOwner, "hover", null);
      const layers = [HIT_LAYER, OTHERS_HIT_LAYER].filter((l) => map.getLayer(l));
      // A mouse only: the box is 3 px either side, as `hitBox` gives it for a mouse.
      const over = layers.length ? map.queryRenderedFeatures(hitBox(ev, 3), { layers }).length > 0 : false;
      setMapCursor(map, hoverOwner, "hover", over ? MAP_CURSOR.pointer : null);
    };
    map.on("click", onClick);
    const stopPress = onMapPress(map, { down: onDown, up: onUp, cancel: () => pull && endPull() });
    map.on("mousemove", onHover);
    return () => {
      map.off("click", onClick);
      stopPress();
      map.off("mousemove", onHover);
      setMapCursor(map, hoverOwner, "hover", null);
    };
  }, [map, run, setNote, hoverOwner, engine, latest, setDepotAuto, setDepotId, setSelected, setTool, toStop]);

  useMapCursor(map, "tool", tool === "add" || tool === "stop" || tool === "depot" ? MAP_CURSOR.pin : null);

  // Markers for points and the depot, rebuilt on every change: small dots when zoomed out (map/stopRules).
  const full = useZoomAtLeast(map, STOP_RULES.bus.dot);
  useEffect(() => {
    if (!map) return;
    const draggable = tool === "select" || tool === "add" || tool === "stop";
    const markers: Marker[] = view.points.map((p) => {
      const el = pointElement(p, color, p.id === selected, !full && p.id !== selected);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setSelected(p.id);
      });
      const m = new Marker({ element: el, draggable }).setLngLat(p.lonlat).addTo(map);
      m.on("dragend", () => {
        const { lng, lat } = m.getLngLat();
        // A stop dropped close to a stop or station of another project shown on the map goes onto it.
        const to: LonLat = p.kind === "via" ? [lng, lat] : snappedOr(map, [lng, lat]);
        run((e) => e.movePoint(p.id, to));
        setSelected(p.id);
      });
      return m;
    });
    if (view.depot) {
      // A shared depot's gates move in the depot tool only.
      const m = new Marker({ element: depotElement(), draggable: draggable && !depotId })
        .setLngLat(view.depot)
        .addTo(map);
      m.on("dragend", () => {
        const { lng, lat } = m.getLngLat();
        run((e) => e.setDepot([lng, lat]));
      });
      markers.push(m);
    }
    return () => markers.forEach((m) => m.remove());
  }, [map, view, selected, color, tool, run, depotId, full, setSelected]);

  // Keyboard: V, S, P and D pick tools; Delete removes the selected point; Escape stops what is going on.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (typingKey(ev)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const sel = latest.current.selected;
      const key = ev.key.toLowerCase();
      if (key === "v") setTool("select");
      else if (key === "p") setTool("add");
      else if (key === "s") setTool("stop");
      else if (key === "d") pickTool("depot");
      else if ((ev.key === "Delete" || ev.key === "Backspace") && sel !== null) {
        run((e) => e.deletePoint(sel));
        setSelected(null);
      } else if (ev.key === "Escape") {
        // First stop what is going on (adding points, placing the depot), then clear the selection.
        if (latest.current.tool !== "select") setTool("select");
        else setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run, pickTool, latest, setSelected, setTool]);
}
