import { ScenarioField } from "../scenarios/ScenarioField";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useEngineValue } from "../../shell/useEngineValue";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEngineText, engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { CommentBadge, ObjectComments } from "../comments/Comments";
import { useCommentFocus } from "../comments/focus";
import { usePublishChecks } from "../../shell/checks";
import type { MessageKey } from "../../i18n/messages";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { SavedStreetLine } from "../street-lines/saved";
import { MODES } from "../street-lines/modes";
import type { LonLat, Mode } from "../street-lines/types";
import { depotIssueFixes } from "./depotFixes";
import { loadDepotEngine } from "./engine";
import {
  DEPOT_LAYERS,
  depotsGeoJson,
  draftGeoJson,
  ensureDepotLayers,
  removeDepotLayers,
  setDepotData,
  sweptGeoJson,
} from "./mapLayers";
import {
  ALL_MODES,
  depotFit,
  MIN_CORNERS,
  depotInput,
  inRing,
  lineFleet,
  linesOf,
  typicalVehicle,
  lineVehicle,
  moveLane,
  newDepot,
  newId,
  resizeLane,
  ringArea,
  scaledOutline,
  snapToRing,
  withCornerEdit,
  withOutline,
  ZONE_COLOR,
  ZONE_KINDS,
  ZONE_LABEL,
  zonesOutside,
} from "./model";
import type {
  DepotEngine,
  DepotEngineLoader,
  DepotsDoc,
  GateKind,
  Issue,
  Lane,
  LaneAngle,
  Report,
  SavedDepot,
  Sizing,
  Zone,
} from "./types";
import { withUnit } from "../../i18n/units";
import { typingKey } from "../../shell/typing";
import { useConsoleMessage } from "../../shell/messageConsole";
import { MAP_CURSOR, useMapCursor } from "../../map/mapCursor";
import { HintButton } from "../../shell/HintButton";
import {
  AngleIcon,
  BoltIcon,
  BusIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DrawAreaIcon,
  GateBothIcon,
  GateInIcon,
  GateOutIcon,
  HelpIcon,
  LaneIcon,
  LayoutIcon,
  MoveIcon,
  PlusIcon,
  RulerIcon,
  TrashIcon,
  WholeAreaIcon,
} from "../../shell/icons";
import { type CornerEdit, useOutlineCorners } from "./useOutlineCorners";

/** No swept path: one value, so the map is not redrawn on each render. */
const NO_PATH: never[] = [];

type Tool =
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

const GATE_LABEL: Record<GateKind, MessageKey> = {
  entrance: "depot.gate.entrance",
  exit: "depot.gate.exit",
  both: "depot.gate.both",
};
const ANGLES: LaneAngle[] = [90, 60, 45];
const NO_LINES: readonly SavedStreetLine[] = [];

interface Props {
  /** The map to draw on; `null` until the map has loaded. */
  map: MapLibreMap | null;
  /** Where the side panel renders; inline when `null`. */
  panel?: HTMLElement | null;
  /** The project's depots (drawing kind `depots`). */
  doc: DepotsDoc | null;
  /** Told about every change, so the project can save it. */
  onDoc: (doc: DepotsDoc) => void;
  /** The project's street lines: those using a depot set its vehicles and fleet. */
  lines?: readonly SavedStreetLine[];
  /** Project preferences: the depot values `depot.*` the project changed. */
  prefs?: PreferencesDoc["values"];
  /** Depot layout module loader; tests inject a fake. */
  loadEngine?: DepotEngineLoader;
}

/** The object type a comment chosen in the console brings up here. */
const DEPOT_FOCUS = ["depot"] as const;

/**
 * Purpose: the road depot tool (07-simulation §7): depots shared by all bus, BRT, trolleybus and intercity
 * bus lines. The planner draws the outline, places entrance and exit gates on it, draws zones (parking,
 * charging, maintenance, reserve, circulation) with straight or angled bays, and lets the auto layout fill
 * them with drive-through lanes; lanes can then be moved, copied, resized, given chargers or removed. Every
 * change is checked: the swept path in and out of each lane, the driving network from the entrances and to
 * the exits, and a slot for every vehicle of the lines using the depot. Dynamic sizing tells the area the
 * fleet needs and what the outline holds.
 * Side effects: adds layers and a click handler to the map while mounted; runs the depot layout module.
 */
export function DepotEditor({
  map,
  panel = null,
  doc,
  onDoc,
  lines = NO_LINES,
  prefs,
  loadEngine = loadDepotEngine,
}: Props) {
  const { t, tn } = useI18n();
  const engineText = useEngineText();
  // One list while there is no document, so the map layers are not set again on every render.
  const depots = useMemo(() => doc?.depots ?? [], [doc?.depots]);
  // No depot is open until one is picked, so a depot's settings only show for it.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = depots.find((d) => d.id === selectedId) ?? null;
  const [tool, setTool] = useState<Tool>({ kind: "idle" });
  const [laneId, setLaneId] = useState<string | null>(null);
  const [engine, setEngine] = useState<DepotEngine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [layoutIssues, setLayoutIssues] = useState<Issue[]>([]);
  const [sizing, setSizing] = useState<Sizing | null>(null);
  const [busy, setBusy] = useState<MessageKey | null>(null);
  const lane = selected?.layout?.lanes.find((l) => l.id === laneId) ?? null;
  // A comment on a depot chosen in the console: open the depot and bring the map onto its outline.
  const { focus, done } = useCommentFocus(DEPOT_FOCUS);
  useEffect(() => {
    if (!focus) return;
    done(focus.n);
    const d = depots.find((x) => x.id === focus.id);
    if (!d) return;
    setSelectedId(d.id);
    if (!map || d.boundary.length === 0) return;
    const lon = d.boundary.map((p) => p[0]);
    const lat = d.boundary.map((p) => p[1]);
    map.fitBounds(
      [
        [Math.min(...lon), Math.min(...lat)],
        [Math.max(...lon), Math.max(...lat)],
      ],
      { padding: 60, maxZoom: 18 },
    );
  }, [focus, done, depots, map]);

  useEffect(() => {
    let alive = true;
    loadEngine()
      .then((e) => alive && setEngine(e))
      .catch((err) => alive && setError(engineErrorText(err)));
    return () => {
      alive = false;
    };
  }, [loadEngine]);

  /** Purpose: save the depots with one of them changed (or removed when `next` is null). */
  const save = (id: string, next: SavedDepot | null) =>
    onDoc({ depots: next ? depots.map((d) => (d.id === id ? next : d)) : depots.filter((d) => d.id !== id) });
  const patch = (f: (d: SavedDepot) => SavedDepot) => selected && save(selected.id, f(selected));
  const setLanes = (f: (lanes: Lane[]) => Lane[]) =>
    patch((d) => ({ ...d, layout: { lanes: f(d.layout?.lanes ?? []), aisles: d.layout?.aisles ?? [] } }));

  const input = useMemo(
    () => (selected ? depotInput(selected, lines, prefs) : null),
    [selected, lines, prefs],
  );
  const inputKey = input ? JSON.stringify(input) : "";

  // Check the depot a moment after each change: swept paths, driving network, capacity.
  useEffect(() => {
    setReport(null);
    if (!engine || !inputKey) return;
    const parsed = JSON.parse(inputKey) as NonNullable<typeof input>;
    if (parsed.boundary.length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => engine.analyse(parsed))
        .then(
          (r) => {
            if (!live) return;
            setReport(r);
            setError(null);
          },
          (err: unknown) => live && setError(engineErrorText(err)),
        );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [engine, inputKey]);

  // The picked lane's swept path in and out.
  const swept =
    useEngineValue(
      () => (engine && input && lane ? engine.envelope(input, lane.id) : []),
      // `inputKey` stands for the input, and the lane is read by its id.
      [engine, inputKey, lane?.id],
      () => undefined,
    ) ?? NO_PATH;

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
    const setLanesOf = (d: SavedDepot, f: (lanes: Lane[]) => Lane[]) =>
      save(d.id, { ...d, layout: { lanes: f(d.layout?.lanes ?? []), aisles: d.layout?.aisles ?? [] } });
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
    const l = latest.current.lane;
    if (!l) return;
    setLanes((ls) => ls.filter((x) => x.id !== l.id));
    setLaneId(null);
  }

  // The open depot as it was when opened (null: made new), so Cancel puts it back or removes it.
  const before = useRef<{ id: string; depot: SavedDepot | null } | null>(null);
  useEffect(() => {
    if (!selectedId) before.current = null;
    else if (before.current?.id !== selectedId)
      before.current = {
        id: selectedId,
        depot: latest.current.depots.find((d) => d.id === selectedId) ?? null,
      };
  }, [selectedId]);
  /** Purpose: back to the list of depots, keeping the changes made (`keep`) or undoing them. */
  // Saves a name still waiting for its pause, before the depot is put back or deleted.
  const flushName = useRef<(() => boolean) | null>(null);
  const closeDepot = (keep: boolean) => {
    const named = flushName.current?.() ?? false;
    const b = before.current;
    const now = b && latest.current.depots.find((d) => d.id === b.id);
    // Put back only when something changed, so Cancel on an untouched depot is not a change.
    if (!keep && b && (named || JSON.stringify(now ?? null) !== JSON.stringify(b.depot))) save(b.id, b.depot);
    setSelectedId(null);
    setLaneId(null);
    setTool({ kind: "idle" });
  };

  const addDepot = () => {
    const d = newDepot(t("depot.newName", { n: depots.length + 1 }));
    before.current = { id: d.id, depot: null };
    onDoc({ depots: [...depots, d] });
    setSelectedId(d.id);
    setLaneId(null);
    setSizing(null);
    setLayoutIssues([]);
    setTool({ kind: "outline", points: [] });
  };

  const autoLayout = () => {
    if (!engine || !input || !selected) return;
    setBusy("depot.busy.layout");
    // Let the panel show the note before the layout runs.
    setTimeout(async () => {
      try {
        const g = await engine.generate({ ...input, layout: null });
        save(selected.id, { ...selected, layout: g.layout });
        setLayoutIssues(g.issues);
        setLaneId(null);
        setError(null);
      } catch (err) {
        setError(engineErrorText(err));
      }
      setBusy(null);
    }, 20);
  };

  const size = () => {
    if (!engine || !input) return;
    setBusy("depot.busy.size");
    setTimeout(async () => {
      try {
        setSizing(await engine.size(input));
        setError(null);
      } catch (err) {
        setError(engineErrorText(err));
      }
      setBusy(null);
    }, 20);
  };

  // Shrink the outline to the area the fleet needs at one parking angle, keeping its shape, and lay it out again.
  const shrink = (area_m2: number) => {
    if (!engine || !selected) return;
    setBusy("depot.busy.layout");
    setTimeout(async () => {
      try {
        const next = withOutline(selected, scaledOutline(selected.boundary, area_m2));
        const nextInput = depotInput(next, lines, prefs);
        const g = await engine.generate({ ...nextInput, layout: null });
        save(selected.id, { ...next, layout: g.layout });
        setLayoutIssues(g.issues);
        setSizing(await engine.size({ ...nextInput, layout: g.layout }));
        setLaneId(null);
        setError(null);
      } catch (err) {
        setError(engineErrorText(err));
      }
      setBusy(null);
    }, 20);
  };

  // Set a zone to straight lanes and lay the depot out again, for a vehicle that cannot turn into angled ones.
  const straightLanes = (zoneId: string) => {
    if (!engine || !selected) return;
    const next = {
      ...selected,
      zones: selected.zones.map((z) => (z.id === zoneId ? { ...z, angle_deg: 90 as LaneAngle } : z)),
    };
    save(selected.id, next);
    setBusy("depot.busy.layout");
    setTimeout(async () => {
      try {
        const g = await engine.generate({ ...depotInput(next, lines, prefs), layout: null });
        save(selected.id, { ...next, layout: g.layout });
        setLayoutIssues(g.issues);
        setLaneId(null);
        setError(null);
      } catch (err) {
        setError(engineErrorText(err));
      }
      setBusy(null);
    }, 20);
  };

  const fixActions = {
    drawOutline: () => setTool({ kind: "outline", points: [] }),
    addGate: (gate: GateKind) => setTool({ kind: "gate", gate }),
    drawZone: () => setTool({ kind: "zone", points: [] }),
    autoLayout,
    selectLane: (id: string) => setLaneId(id),
    removeLane: (id: string) => {
      setLanes((ls) => ls.filter((x) => x.id !== id));
      if (laneId === id) setLaneId(null);
    },
    straightLanes,
    addChargers: (slots: { lane: string; slot: string }[]) =>
      setLanes((ls) =>
        ls.map((l) => ({
          ...l,
          slots: l.slots.map((s) =>
            slots.some((x) => x.lane === l.id && x.slot === s.id) ? { ...s, charger: true } : s,
          ),
        })),
      ),
  };
  const fixTexts = {
    drawOutline: t("depot.drawOutline"),
    addEntrance: t("depot.addGate", { kind: t("depot.gate.entrance") }),
    addExit: t("depot.addGate", { kind: t("depot.gate.exit") }),
    drawZone: t("depot.drawZone"),
    autoLayout: t("depot.autoLayout"),
    relayout: t("depot.relayout"),
    selectLane: t("fix.selectLane"),
    removeLane: t("depot.removeLane"),
    straightLanes: t("fix.straightLanes"),
    addChargers: (count: number) => tn("fix.addChargers", count),
  };

  const drawing = tool.kind === "outline" || tool.kind === "zone";
  const using = selected ? linesOf(selected, lines) : [];
  // The vehicles of the lines using the depot, for the zones' "sized for", and the typical vehicle of each
  // mode the depot takes, so a mode (intercity coaches, say) can have its own slots before its lines use it.
  const vehicleKeys: [string, string][] = (input?.vehicles ?? []).map((v) => [
    v.key,
    `${v.name || t("street.vehicleTypical", { mode: t(MODES[v.key.split(":")[1] as Mode]?.label ?? "mode.bus") })} (${v.length_m} m)`,
  ]);
  for (const m of selected?.modes ?? []) {
    const v = typicalVehicle(m);
    if (!vehicleKeys.some(([k]) => k === v.key))
      vehicleKeys.push([
        v.key,
        `${t("street.vehicleTypical", { mode: t(MODES[m].label) })} (${v.length_m} m)`,
      ]);
  }
  const vehicleName = (key: string) => vehicleKeys.find(([k]) => k === key)?.[1] ?? key;
  const issues = [
    ...(selected ? zonesOutside(selected) : []).map((n) => ({
      severity: "warning" as const,
      subject: null,
      message: t("depot.zoneOutside", { n }),
    })),
    ...layoutIssues,
    ...(report?.issues ?? []),
    ...(report?.capacity.issues ?? []).filter(
      (i) => !(report?.issues ?? []).some((j) => j.message === i.message),
    ),
  ].map((i) => ({ ...i, message: "msg" in i ? engineText({ text: i.message, msg: i.msg }) : i.message }));
  // In a project the checks go to the notifications button in the top bar; on its own the panel lists them.
  const checksElsewhere = usePublishChecks(
    "depots",
    selected ? t("checks.depot", { name: selected.name }) : t("create.depots"),
    selected
      ? issues.map((i) => ({
          severity: i.severity,
          text: i.message,
          ...(map && selected.boundary.length >= 3 ? { onShow: () => fitDepot(map, selected.boundary) } : {}),
          fixes: depotIssueFixes(i, selected, report, fixActions, fixTexts),
        }))
      : [],
  );
  // With the message console on (App settings), the hint, the work in progress and failures are lines there.
  const source = t("depot.title");
  const hint = !selected
    ? null
    : drawing
      ? t(tool.kind === "outline" ? "depot.hint.outline" : "depot.hint.zone")
      : tool.kind === "gate"
        ? t("depot.hint.gate")
        : tool.kind === "corner"
          ? t("depot.hint.corner", { n: tool.index + 1 })
          : lane && (tool.kind === "move" || tool.kind === "copy")
            ? t("depot.hint.place")
            : !lane && selected.layout
              ? `${t("depot.hint.pick")} ${t("depot.hint.corners")}`
              : selected.boundary.length >= 3
                ? t("depot.hint.corners")
                : null;
  useConsoleMessage("tool", source, hint);
  useConsoleMessage("system", source, busy ? t(busy) : null);
  useConsoleMessage("error", source, error ? t("depot.failed", { error }) : null);
  const laneCheck = lane && report?.lanes.find((c) => c.lane === lane.id);
  const laneReach = lane && report?.reach.find((r) => r.lane === lane.id);

  const body = (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-6 text-sm md:px-5">
      <h2 className="flex min-h-10 items-center text-lg font-semibold">{t("depot.title")}</h2>

      {!selected && (
        <section>
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">{t("depot.list")}</h3>
          <ul className="mt-1 flex flex-col">
            {depots.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  aria-current={d.id === selectedId}
                  onClick={() => {
                    setSelectedId(d.id);
                    setLaneId(null);
                    setSizing(null);
                    setLayoutIssues([]);
                    if (map && d.boundary.length >= 3) fitDepot(map, d.boundary);
                  }}
                  className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-slate-100 aria-[current=true]:bg-amber-50"
                >
                  <span className="bidi-name min-w-0 flex-1 truncate font-medium">{d.name}</span>
                  <span className="shrink-0 text-xs text-slate-500">
                    {t("depot.slotsN", {
                      n: (d.layout?.lanes ?? []).reduce((s, l) => s + l.slots.length, 0),
                    })}
                  </span>
                  <CommentBadge type="depot" id={d.id} />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn mt-2 inline-flex min-h-10 items-center gap-1.5"
            onClick={addDepot}
          >
            <PlusIcon size={18} />
            {t("depot.add")}
          </button>
        </section>
      )}

      {selected && (
        <section
          aria-label={selected.name}
          className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3"
        >
          <div className="flex items-end gap-2">
            <label className="block min-w-0 flex-1">
              <span className="font-medium">{t("depot.name")}</span>
              <NameInput
                key={selected.id}
                value={selected.name}
                onCommit={(name) => save(selected.id, { ...selected, name })}
                flush={flushName}
              />
            </label>
          </div>
          <ScenarioField object={{ kind: "depots", list: "depots", key: selected.id }} className="mt-0" />
          <fieldset>
            <legend className="font-medium">{t("depot.modes")}</legend>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              {ALL_MODES.map((m) => (
                <label key={m} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={selected.modes.includes(m)}
                    onChange={(e) =>
                      patch((d) => ({
                        ...d,
                        modes: e.target.checked ? [...d.modes, m] : d.modes.filter((x) => x !== m),
                      }))
                    }
                  />
                  {t(MODES[m].label)}
                </label>
              ))}
            </div>
          </fieldset>

          {/* Outline */}
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <h3 className="font-medium">{t("depot.outline")}</h3>
              <span className="text-slate-600">
                {selected.boundary.length >= 3
                  ? t("depot.area", { area: Math.round(ringArea(selected.boundary)).toLocaleString() })
                  : t("depot.noOutline")}
              </span>
            </div>
            {tool.kind === "corner" && (
              <div className="mt-1 flex items-center gap-2">
                <span className="min-w-0 flex-1">{t("depot.corner", { n: tool.index + 1 })}</span>
                <HintButton
                  label={t("depot.removeCorner")}
                  icon={<TrashIcon />}
                  disabled={selected.boundary.length <= MIN_CORNERS}
                  onClick={() => editCorner({ kind: "remove", i: tool.index })}
                />
                <HintButton
                  label={t("depot.cornerDone", { n: tool.index + 1 })}
                  icon={<CheckIcon />}
                  onClick={() => setTool({ kind: "idle" })}
                />
              </div>
            )}
            {drawing ? (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn btn-pri min-h-10"
                  disabled={tool.points.length < 3}
                  onClick={() => finish(tool)}
                >
                  {t("depot.finish")}
                </button>
                <button type="button" className="btn min-h-10" onClick={() => setTool({ kind: "idle" })}>
                  {t("depot.cancel")}
                </button>
              </div>
            ) : selected.boundary.length < 3 ? (
              <button
                type="button"
                className="btn btn-pri mt-1 inline-flex min-h-10 items-center gap-1.5"
                onClick={() => setTool({ kind: "outline", points: [] })}
              >
                <DrawAreaIcon size={18} />
                {t("depot.drawOutline")}
              </button>
            ) : null}
          </div>

          {/* Gates */}
          <div>
            <SectionHead title={t("depot.gates")} note={t("depot.gatesNote")}>
              {tool.kind !== "gate" &&
                (Object.keys(GATE_LABEL) as GateKind[]).map((k) => (
                  <HintButton
                    key={k}
                    label={t("depot.addGate", { kind: t(GATE_LABEL[k]) })}
                    icon={<GateIcon kind={k} />}
                    disabled={selected.boundary.length < 3}
                    onClick={() => setTool({ kind: "gate", gate: k })}
                  />
                ))}
            </SectionHead>
            <ul className="mt-1 flex flex-col gap-1">
              {selected.gates.map((g, i) => (
                <li key={g.id} className="flex items-center gap-2">
                  <span className="flex w-10 shrink-0 items-center gap-1 text-slate-500">
                    <GateIcon kind={g.kind} size={16} />
                    {i + 1}
                  </span>
                  <select
                    aria-label={t("depot.gateKind")}
                    value={g.kind}
                    onChange={(e) =>
                      patch((d) => ({
                        ...d,
                        gates: d.gates.map((x) =>
                          x.id === g.id ? { ...x, kind: e.target.value as GateKind } : x,
                        ),
                      }))
                    }
                    className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
                  >
                    {(Object.keys(GATE_LABEL) as GateKind[]).map((k) => (
                      <option key={k} value={k}>
                        {t(GATE_LABEL[k])}
                      </option>
                    ))}
                  </select>
                  <HintButton
                    label={t("depot.removeGate", { n: i + 1 })}
                    icon={<TrashIcon size={18} />}
                    onClick={() => patch((d) => ({ ...d, gates: d.gates.filter((x) => x.id !== g.id) }))}
                  />
                </li>
              ))}
            </ul>
            {tool.kind === "gate" && (
              <div className="mt-1 flex items-center gap-2">
                <GateIcon kind={tool.gate} size={18} />
                <span className="min-w-0 flex-1">{t("depot.hint.gate")}</span>
                <button type="button" className="btn min-h-10" onClick={() => setTool({ kind: "idle" })}>
                  {t("depot.cancel")}
                </button>
              </div>
            )}
          </div>

          {/* Zones */}
          <div>
            <SectionHead title={t("depot.zones")} note={t("depot.zonesNote")}>
              {!drawing && (
                <>
                  <HintButton
                    label={t("depot.drawZone")}
                    icon={<DrawAreaIcon />}
                    disabled={selected.boundary.length < 3}
                    onClick={() => setTool({ kind: "zone", points: [] })}
                  />
                  <HintButton
                    label={t("depot.wholeZone")}
                    icon={<WholeAreaIcon />}
                    disabled={selected.boundary.length < 3}
                    onClick={() => finish({ kind: "zone", points: selected.boundary })}
                  />
                </>
              )}
            </SectionHead>
            <ul className="mt-1 flex flex-col gap-2">
              {selected.zones.map((z, i) => (
                <ZoneRow
                  key={z.id}
                  zone={z}
                  index={i}
                  vehicles={vehicleKeys}
                  onChange={(nz) =>
                    patch((d) => ({ ...d, zones: d.zones.map((x) => (x.id === z.id ? nz : x)) }))
                  }
                  onRemove={() => patch((d) => ({ ...d, zones: d.zones.filter((x) => x.id !== z.id) }))}
                />
              ))}
            </ul>
          </div>

          {/* Layout */}
          <div>
            <SectionHead
              title={t("depot.layout")}
              note={`${t("depot.layoutNote")} ${t("depot.sweptNote")}`}
            />
            <button
              type="button"
              className="btn btn-pri mt-1 inline-flex min-h-10 items-center gap-1.5"
              disabled={!engine || selected.boundary.length < 3 || busy !== null}
              onClick={autoLayout}
            >
              <LayoutIcon size={18} />
              {selected.layout ? t("depot.relayout") : t("depot.autoLayout")}
            </button>
            {lane ? (
              <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2">
                <p className="font-medium">
                  {t("depot.lane", { kind: t(ZONE_LABEL[lane.kind]), n: lane.slots.length })}
                </p>
                {laneCheck && (
                  <p className={laneCheck.entry_ok && laneCheck.exit_ok ? "text-slate-600" : "text-red-700"}>
                    {laneCheck.entry_ok && laneCheck.exit_ok
                      ? t("depot.laneOk")
                      : laneCheck.message
                        ? engineText({ text: laneCheck.message, msg: laneCheck.message_msg })
                        : t("depot.laneBad")}
                  </p>
                )}
                {laneReach && (!laneReach.from_entrance || !laneReach.to_exit) && (
                  <p className="text-red-700">{t("depot.laneUnreached")}</p>
                )}
                <div
                  role="group"
                  aria-label={t("depot.slots")}
                  className="mt-1 flex flex-wrap items-center gap-1"
                >
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t("depot.fewer")}
                    disabled={lane.slots.length <= 1}
                    onClick={() =>
                      setLanes((ls) =>
                        ls.map((x) => (x.id === lane.id ? resizeLane(x, x.slots.length - 1) : x)),
                      )
                    }
                  >
                    −
                  </button>
                  <span className="min-w-6 text-center font-mono">{lane.slots.length}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t("depot.more")}
                    onClick={() =>
                      setLanes((ls) =>
                        ls.map((x) => (x.id === lane.id ? resizeLane(x, x.slots.length + 1) : x)),
                      )
                    }
                  >
                    +
                  </button>
                  <HintButton
                    label={t("depot.chargers")}
                    icon={<BoltIcon />}
                    aria-pressed={lane.slots.every((s) => s.charger)}
                    className="icon-btn aria-pressed:bg-green-100 aria-pressed:text-green-800"
                    onClick={() => {
                      const on = !lane.slots.every((s) => s.charger);
                      setLanes((ls) =>
                        ls.map((x) =>
                          x.id === lane.id ? { ...x, slots: x.slots.map((s) => ({ ...s, charger: on })) } : x,
                        ),
                      );
                    }}
                  />
                  <select
                    aria-label={t("depot.ends")}
                    title={t("depot.ends")}
                    className="ms-1 min-h-10 rounded border border-slate-300 bg-white px-1 dark:bg-slate-800"
                    value={lane.dead_end ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      const dead_end = v === "back_in" || v === "back_out" ? v : undefined;
                      setLanes((ls) => ls.map((x) => (x.id === lane.id ? { ...x, dead_end } : x)));
                    }}
                  >
                    <option value="">{t("depot.driveThrough")}</option>
                    <option value="back_in">{t("depot.backIn")}</option>
                    <option value="back_out">{t("depot.backOut")}</option>
                  </select>
                </div>
                {tool.kind === "move" || tool.kind === "copy" ? null : (
                  <div className="mt-1 flex flex-wrap gap-1">
                    <HintButton
                      label={t("depot.move")}
                      icon={<MoveIcon />}
                      onClick={() => setTool({ kind: "move" })}
                    />
                    <HintButton
                      label={t("depot.copy")}
                      icon={<CopyIcon />}
                      onClick={() => setTool({ kind: "copy" })}
                    />
                    <HintButton label={t("depot.removeLane")} icon={<TrashIcon />} onClick={removeLane} />
                    <HintButton
                      label={t("depot.laneDone")}
                      icon={<CheckIcon />}
                      onClick={() => setLaneId(null)}
                    />
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {/* Capacity */}
          {report && (
            <div>
              <h3 className="font-medium">{t("depot.capacity")}</h3>
              <p className="text-slate-600">
                {t("depot.capacitySummary", {
                  parking: report.capacity.slots.parking,
                  charging: report.capacity.slots.charging,
                  reserve: report.capacity.slots.reserve,
                  maintenance: report.capacity.slots.maintenance,
                  chargers: report.capacity.chargers,
                  kw: report.capacity.charger_power_kw,
                })}
              </p>
              {report.capacity.rows.length > 0 && (
                <table className="mt-1 w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500">
                      <th className="font-normal">{t("depot.col.vehicle")}</th>
                      <th className="text-right font-normal">{t("depot.col.needed")}</th>
                      <th className="text-right font-normal">{t("depot.col.slots")}</th>
                      <th className="text-right font-normal">{t("depot.col.placed")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.capacity.rows.map((r) => (
                      <tr key={r.vehicle} className={r.placed < r.needed ? "text-red-700" : ""}>
                        <td>
                          {r.name} ({r.length_m} m)
                        </td>
                        <td className="text-right font-mono">
                          {r.needed}
                          {r.charging_needed > 0 && ` (${r.charging_needed} ⚡)`}
                        </td>
                        <td className="text-right font-mono">
                          {r.fitting_slots}
                          {r.fitting_charging > 0 && ` (${r.fitting_charging} ⚡)`}
                        </td>
                        <td className="text-right font-mono">{r.placed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* Lines */}
          <div>
            <SectionHead title={t("depot.lines")} note={t("depot.linesNote")} />
            {using.length === 0 ? (
              <p className="text-slate-600">{t("depot.noLines")}</p>
            ) : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {using.map(({ line, index }) => {
                  const problem = depotFit(selected, line);
                  return (
                    <li key={index} className="flex justify-between gap-2">
                      <span className="min-w-0 truncate">
                        {line.name || t("depot.lineN", { n: index + 1 })}
                      </span>
                      <span className={`shrink-0 ${problem ? "text-red-700" : "text-slate-500"}`}>
                        {problem
                          ? problem === "depot.fit.size"
                            ? `${t(problem)}: ${withUnit(lineVehicle(line).length_m, "m")}`
                            : t(problem)
                          : t("depot.vehiclesN", { n: lineFleet(line, prefs) })}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Sizing */}
          <div>
            <SectionHead title={t("depot.sizing")} note={t("depot.sizingNote")} />
            <button
              type="button"
              className="btn mt-1 inline-flex min-h-10 items-center gap-1.5"
              disabled={!engine || busy !== null}
              onClick={size}
            >
              <RulerIcon size={18} />
              {t("depot.size")}
            </button>
            {sizing && (
              <div className="mt-1">
                <p className="text-slate-600">
                  {t("depot.sizingFor", { n: sizing.fleet, vehicle: vehicleName(sizing.vehicle) })}
                </p>
                <table className="mt-1 w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500">
                      <th className="font-normal">{t("depot.col.angle")}</th>
                      <th className="text-right font-normal">{t("depot.col.area")}</th>
                      <th className="text-right font-normal">{t("depot.col.rect")}</th>
                      <th className="text-right font-normal">{t("depot.col.holds")}</th>
                      <th>
                        <span className="sr-only">{t("depot.shrink")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {[90, 60, 45].map((angle) => {
                      const f = sizing.footprints.find((x) => x.angle_deg === angle);
                      const holds = sizing.holds.find((h) => h.angle_deg === angle);
                      if (!f && !holds) return null;
                      return (
                        <tr key={angle}>
                          <td>{angle}°</td>
                          <td className="text-right font-mono">
                            {f ? `${Math.round(f.area_m2).toLocaleString()} m²` : "–"}
                          </td>
                          <td className="text-right font-mono">
                            {f ? `${Math.round(f.width_m)} × ${withUnit(Math.round(f.depth_m), "m")}` : "–"}
                          </td>
                          <td className="text-right font-mono">{holds ? holds.vehicles : "–"}</td>
                          <td className="text-right">
                            {f && f.area_m2 < 0.98 * ringArea(selected.boundary) && (
                              <button
                                type="button"
                                className="btn min-h-8 px-2 text-xs"
                                disabled={busy !== null}
                                aria-label={t("depot.shrinkTo", { angle })}
                                onClick={() => shrink(f.area_m2)}
                              >
                                {t("depot.shrink")}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Issues */}
          {!checksElsewhere && issues.length > 0 && (
            <div>
              <h3 className="font-medium">{t("depot.issues")}</h3>
              <ul className="mt-1 flex flex-col gap-1">
                {issues.map((i, k) => (
                  <li
                    key={k}
                    className={
                      i.severity === "error"
                        ? "text-red-700"
                        : i.severity === "warning"
                          ? "text-amber-800"
                          : "text-slate-600"
                    }
                  >
                    {i.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {before.current?.depot !== null && (
            <button
              type="button"
              className="btn inline-flex min-h-10 w-fit items-center gap-1.5 text-red-700"
              onClick={() => {
                flushName.current?.();
                save(selected.id, null);
                before.current = null;
                closeDepot(true);
              }}
            >
              <TrashIcon size={18} />
              {t("depot.delete")}
            </button>
          )}
          <ObjectComments type="depot" id={selected.id} />
          {/* Back to the list: keep the changes, or undo them (a depot made new is removed). */}
          <div className="sticky bottom-0 -mx-3 -mb-3 flex gap-2 rounded-b-xl border-t border-slate-200 bg-white p-3 dark:bg-slate-900">
            <button
              type="button"
              className="btn btn-pri inline-flex min-h-10 items-center gap-1.5"
              onClick={() => closeDepot(true)}
            >
              <CheckIcon size={18} />
              {t("depot.accept")}
            </button>
            <button
              type="button"
              className="btn inline-flex min-h-10 items-center gap-1.5"
              onClick={() => closeDepot(false)}
            >
              <CloseIcon size={18} />
              {before.current?.depot === null ? t("depot.discardNew") : t("depot.cancel")}
            </button>
          </div>
        </section>
      )}
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
        {ZONE_KINDS.map((k) => (
          <li key={k} className="flex items-center gap-1">
            <span className="inline-block size-3 rounded-sm" style={{ background: ZONE_COLOR[k] }} />
            {t(ZONE_LABEL[k])}
          </li>
        ))}
      </ul>
    </div>
  );
  return panel ? createPortal(body, panel) : body;
}

/** One zone in the panel: kind, bay angle, vehicles per lane, the vehicle the slots are sized for. */
function ZoneRow({
  zone,
  index,
  vehicles,
  onChange,
  onRemove,
}: {
  zone: Zone;
  index: number;
  vehicles: [string, string][];
  onChange: (z: Zone) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const slots = zone.kind !== "circulation";
  return (
    <li
      className="rounded-lg border border-slate-200 p-2"
      style={{ borderLeft: `4px solid ${ZONE_COLOR[zone.kind]}` }}
    >
      <div className="flex items-center gap-2">
        <span className="text-slate-500">{index + 1}</span>
        <select
          aria-label={t("depot.zoneKind")}
          value={zone.kind}
          onChange={(e) => onChange({ ...zone, kind: e.target.value as Zone["kind"] })}
          className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
        >
          {ZONE_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(ZONE_LABEL[k])}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500">{Math.round(ringArea(zone.ring)).toLocaleString()} m²</span>
        <HintButton
          label={t("depot.removeZone", { n: index + 1 })}
          icon={<TrashIcon size={18} />}
          onClick={onRemove}
        />
      </div>
      {slots && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <ZoneField icon={<AngleIcon size={18} />} label={t("depot.angle")}>
            <select
              aria-label={t("depot.angle")}
              title={t("depot.angle")}
              value={zone.angle_deg}
              onChange={(e) => onChange({ ...zone, angle_deg: Number(e.target.value) as LaneAngle })}
              className="rounded border border-slate-300 p-0.5"
            >
              {ANGLES.map((a) => (
                <option key={a} value={a}>
                  {a === 90 ? t("depot.straight") : t("depot.angled", { a })}
                </option>
              ))}
            </select>
          </ZoneField>
          <ZoneField icon={<LaneIcon size={18} />} label={t("depot.perLane")}>
            <select
              aria-label={t("depot.perLane")}
              title={t("depot.perLane")}
              value={zone.vehicles_per_lane ?? ""}
              onChange={(e) =>
                onChange({ ...zone, vehicles_per_lane: e.target.value ? Number(e.target.value) : null })
              }
              className="rounded border border-slate-300 p-0.5"
            >
              <option value="">{t("depot.auto")}</option>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </ZoneField>
          <ZoneField icon={<BusIcon size={18} />} label={t("depot.sizedFor")}>
            <select
              aria-label={t("depot.sizedFor")}
              title={t("depot.sizedFor")}
              value={zone.vehicle ?? ""}
              onChange={(e) => onChange({ ...zone, vehicle: e.target.value || null })}
              className="min-w-0 rounded border border-slate-300 p-0.5"
            >
              <option value="">{t("depot.longest")}</option>
              {vehicles.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </ZoneField>
        </div>
      )}
    </li>
  );
}

/** Purpose: one of a zone's settings: its icon (named on hover, read out with the field) and its field. */
function ZoneField({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-slate-500" title={label}>
      {icon}
      {children}
    </span>
  );
}

/** How long typing in the name pauses before the name is saved, ms. */
const NAME_PAUSE_MS = 500;

/**
 * Purpose: the depot's name field. What is typed stays in the field and is saved after a short pause, on leaving
 * the field or on Enter: saving each key changed the whole drawing (saved on the device, an undo step, the map and
 * the depot check again), which made typing lag.
 * Inputs: the saved name, what saves a new one, and a place to put what saves a waiting name now (for the panel
 * to save it before it puts the depot back or deletes it).
 */
function NameInput({
  value,
  onCommit,
  flush,
}: {
  value: string;
  onCommit: (name: string) => void;
  flush: { current: (() => boolean) | null };
}) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The latest values for the pause and for leaving the panel, so the last name typed is not lost.
  const now = useRef({ text, value, onCommit });
  now.current = { text, value, onCommit };
  /** Saves the name typed, if it changed; whether it did. */
  const commit = (): boolean => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const { text: x, value: v, onCommit: f } = now.current;
    if (x === v) return false;
    // Saved: leaving the panel before the new name comes back does not save it again (over a Cancel or Delete).
    now.current.value = x;
    f(x);
    return true;
  };
  flush.current = commit;
  // The name changed elsewhere (undo, someone else): show it, unless a change typed here is still waiting.
  useEffect(() => {
    if (timer.current === undefined) setText(value);
  }, [value]);
  // Leaving the panel saves a name still waiting for its pause.
  useEffect(
    () => () => {
      commit();
      flush.current = null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saved once, on leaving
    [],
  );
  return (
    <input
      className="input mt-1 w-full"
      autoComplete="off"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        clearTimeout(timer.current);
        timer.current = setTimeout(commit, NAME_PAUSE_MS);
      }}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}

/** Purpose: the icon of a gate kind: in, out, or both ways. */
function GateIcon({ kind, size }: { kind: GateKind; size?: number }) {
  return kind === "entrance" ? (
    <GateInIcon size={size} />
  ) : kind === "exit" ? (
    <GateOutIcon size={size} />
  ) : (
    <GateBothIcon size={size} />
  );
}

/**
 * Purpose: a section's heading with its icon buttons beside it, and its explanation behind an (i) button, so the
 * panel shows names and actions and a planner reads the longer text only when they ask for it.
 */
function SectionHead({
  title,
  note,
  level = 3,
  children,
}: {
  title: string;
  note?: string;
  level?: 2 | 3;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const H = level === 2 ? "h2" : "h3";
  return (
    <div>
      <div className="flex min-h-10 items-center gap-1">
        <H className={level === 2 ? "text-lg font-semibold" : "font-medium"}>{title}</H>
        {note && (
          <button
            type="button"
            className="icon-btn text-slate-500"
            aria-label={t("depot.about", { section: title })}
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((o) => !o)}
          >
            <HelpIcon size={18} />
          </button>
        )}
        <span className="ms-auto flex flex-wrap justify-end gap-1">{children}</span>
      </div>
      {note && (
        <p id={id} hidden={!open} className="mb-1 text-slate-600">
          {note}
        </p>
      )}
    </div>
  );
}

/** Purpose: move the map to a depot's outline. */
function fitDepot(map: MapLibreMap, b: readonly LonLat[]): void {
  const xs = b.map((p) => p[0]);
  const ys = b.map((p) => p[1]);
  map.fitBounds(
    [
      [Math.min(...xs), Math.min(...ys)],
      [Math.max(...xs), Math.max(...ys)],
    ],
    { padding: 60, maxZoom: 19 },
  );
}
