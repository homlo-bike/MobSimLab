import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { MAP_CURSOR, useMapCursor } from "../../map/mapCursor";
import { typingKey } from "../../shell/typing";
import type { LonLat } from "../street-lines/types";
import {
  DEPOT_LAYERS,
  depotsGeoJson,
  draftGeoJson,
  ensureDepotLayers,
  removeDepotLayers,
  setDepotData,
  sweptGeoJson,
} from "./mapLayers";
import { inRing, moveLane, newId, snapToRing, withCornerEdit, withOutline } from "./model";
import type { GateKind, Lane, Report, SavedDepot, Zone } from "./types";
import { type CornerEdit, useOutlineCorners } from "./useOutlineCorners";

/** The depot tool in use on the map. */
export type Tool =
  | { kind: "idle" }
  | { kind: "outline"; points: LonLat[] }
  | { kind: "zone"; points: LonLat[] }
  | { kind: "gate"; gate: GateKind }
  | { kind: "move" }
  | { kind: "copy" }
  /** A corner of the outline is picked: a click on the map moves it there. */
  | { kind: "corner"; index: number };

/** The map's pointer with each depot tool (none: the map's grab hand). */
const DEPOT_TOOL_CURSOR: Record<Tool["kind"], string | null> = {
  idle: null,
  outline: MAP_CURSOR.draw,
  zone: MAP_CURSOR.draw,
  gate: MAP_CURSOR.aim,
  move: MAP_CURSOR.move,
  copy: MAP_CURSOR.copy,
  corner: MAP_CURSOR.aim,
};

interface DepotMapInputs {
  /** The map to draw on; `null` until the map has loaded. */
  map: MapLibreMap | null;
  depots: SavedDepot[];
  selected: SavedDepot | null;
  selectedId: string | null;
  /** The open depot's latest check, for colouring its lanes. */
  report: Report | null;
  /** The picked lane, and its id. */
  lane: Lane | null;
  laneId: string | null;
  /** The picked lane's swept path in and out. */
  swept: LonLat[][];
  tool: Tool;
  setTool: (tool: Tool) => void;
  setSelectedId: (id: string | null) => void;
  setLaneId: (id: string | null) => void;
  /** Saves the depots with one of them changed. */
  save: (id: string, next: SavedDepot | null) => void;
  /** Saves a depot with its lanes changed. */
  setLanesOf: (d: SavedDepot, f: (lanes: Lane[]) => Lane[]) => void;
}

/**
 * Purpose: the depot editor's map: the layers (depots, the outline or zone being drawn, the picked lane's swept
 * path), a click for the tool in use (draw, place a gate, move or copy a lane, move a corner, pick a lane or a
 * depot), the pointer, the outline's corner handles and the keyboard (Escape, Enter, Delete).
 * Output: what the panel also calls: close the outline or zone being drawn, change a corner, remove the picked
 * lane; and the latest tool, depot, lane and depots, for code that runs later than the render.
 * Side effects: adds layers, a click handler, corner markers and a key handler while mounted.
 */
export function useDepotMap(q: DepotMapInputs) {
  const { map, depots, selected, selectedId, report, lane, laneId, swept, tool } = q;
  const { setTool, setSelectedId, setLaneId, save, setLanesOf } = q;

  // Map layers.
  useEffect(() => {
    if (!map) return;
    ensureDepotLayers(map);
    return () => removeDepotLayers(map);
  }, [map]);
  useEffect(() => {
    if (map) setDepotData(map, "depots", depotsGeoJson(depots, selectedId, report, laneId));
  }, [map, depots, selectedId, report, laneId]);
  useEffect(() => {
    if (map)
      setDepotData(
        map,
        "draft",
        draftGeoJson(tool.kind === "outline" || tool.kind === "zone" ? tool.points : []),
      );
  }, [map, tool]);
  useEffect(() => {
    if (map) setDepotData(map, "swept", sweptGeoJson(swept));
  }, [map, swept]);

  // Map clicks for the tool in use.
  const latest = useRef({ tool, selected, lane, depots });
  latest.current = { tool, selected, lane, depots };
  useEffect(() => {
    if (!map) return;
    const onClick = (ev: MapMouseEvent) => {
      const { tool: tl, selected: d, lane: l } = latest.current;
      const at: LonLat = [ev.lngLat.lng, ev.lngLat.lat];
      if (tl.kind === "outline" || tl.kind === "zone") {
        const first = tl.points[0];
        if (first && tl.points.length >= 3) {
          const p = map.project(first);
          if (Math.hypot(p.x - ev.point.x, p.y - ev.point.y) < 10) return finish(tl);
        }
        setTool({ ...tl, points: [...tl.points, at] });
      } else if (tl.kind === "corner" && d) {
        save(d.id, withCornerEdit(d, { kind: "move", i: tl.index, to: at }));
        setTool({ kind: "idle" });
      } else if (tl.kind === "gate" && d) {
        const lonlat = d.boundary.length >= 3 ? snapToRing(d.boundary, at) : at;
        save(d.id, { ...d, gates: [...d.gates, { id: newId("g"), kind: tl.gate, lonlat }] });
        setTool({ kind: "idle" });
      } else if (tl.kind === "move" && d && l) {
        setLanesOf(d, (ls) => ls.map((x) => (x.id === l.id ? moveLane(l, at) : x)));
        setTool({ kind: "idle" });
      } else if (tl.kind === "copy" && d && l) {
        const id = newId("ln");
        setLanesOf(d, (ls) => [...ls, moveLane(l, at, id)]);
        setLaneId(id);
        setTool({ kind: "idle" });
      } else {
        const { x, y } = ev.point;
        const box: [[number, number], [number, number]] = [
          [x - 3, y - 3],
          [x + 3, y + 3],
        ];
        const hit = map.getLayer(DEPOT_LAYERS.slots)
          ? map.queryRenderedFeatures(box, { layers: [DEPOT_LAYERS.slots] })[0]
          : undefined;
        if (hit) {
          setSelectedId(String(hit.properties?.depot));
          setLaneId(String(hit.properties?.lane));
          return;
        }
        const other = latest.current.depots.find((o) => o.boundary.length >= 3 && inRing(o.boundary, at));
        if (other) setSelectedId(other.id);
        setLaneId(null);
      }
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  });

  useMapCursor(map, "tool", DEPOT_TOOL_CURSOR[tool.kind]);

  // The outline's corners: moved, added and removed on the map while no other tool is in use.
  const editCorner = (e: CornerEdit) => {
    const d = latest.current.selected;
    if (!d) return;
    save(d.id, withCornerEdit(d, e));
    setTool(e.kind === "add" ? { kind: "corner", index: e.i + 1 } : { kind: "idle" });
  };
  useOutlineCorners({
    map,
    ring:
      selected && selected.boundary.length >= 3 && (tool.kind === "idle" || tool.kind === "corner")
        ? selected.boundary
        : null,
    picked: tool.kind === "corner" ? tool.index : null,
    onPick: (i) => setTool(i === null ? { kind: "idle" } : { kind: "corner", index: i }),
    onEdit: editCorner,
  });

  // Escape stops drawing; Enter finishes an outline or a zone.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (typingKey(ev)) return;
      const tl = latest.current.tool;
      if (ev.key === "Escape") setTool({ kind: "idle" });
      else if (ev.key === "Enter" && (tl.kind === "outline" || tl.kind === "zone")) finish(tl);
      else if ((ev.key === "Delete" || ev.key === "Backspace") && tl.kind === "corner")
        editCorner({ kind: "remove", i: tl.index });
      else if ((ev.key === "Delete" || ev.key === "Backspace") && latest.current.lane) removeLane();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** Purpose: close the outline or zone being drawn. */
  function finish(tl: Extract<Tool, { kind: "outline" | "zone" }>) {
    const d = latest.current.selected;
    setTool({ kind: "idle" });
    if (!d || tl.points.length < 3) return;
    if (tl.kind === "outline") {
      // Gates stay on the outline; slots that no longer fit go (see withOutline).
      save(d.id, withOutline(d, tl.points));
    } else {
      const zone: Zone = {
        id: newId("z"),
        kind: d.zones.some((z) => z.kind === "parking") ? "charging" : "parking",
        ring: tl.points,
        angle_deg: 90,
        vehicles_per_lane: null,
        vehicle: null,
        aisle_width_m: null,
        heading_deg: null,
      };
      save(d.id, { ...d, zones: [...d.zones, zone] });
    }
  }

  function removeLane() {
    const d = latest.current.selected;
    const l = latest.current.lane;
    if (!d || !l) return;
    setLanesOf(d, (ls) => ls.filter((x) => x.id !== l.id));
    setLaneId(null);
  }

  return { finish, editCorner, removeLane, latest };
}

/** Purpose: move the map to a depot's outline, zoomed in at most to `maxZoom`. */
export function fitDepot(map: MapLibreMap, b: readonly LonLat[], maxZoom = 19): void {
  const xs = b.map((p) => p[0]);
  const ys = b.map((p) => p[1]);
  map.fitBounds(
    [
      [Math.min(...xs), Math.min(...ys)],
      [Math.max(...xs), Math.max(...ys)],
    ],
    { padding: 60, maxZoom },
  );
}
