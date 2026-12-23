import type { Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tNow, useI18n } from "../../i18n/i18n";
import { hashText } from "../../projects/inputKey";
import { distanceM } from "../../map/geo";
import { SavedResultNotice } from "../../projects/SavedResultNotice";
import { fetchMainTiles, fetchStreetTile, loadWasmEngine } from "./engine";
import { LinePanel, type PanelActions, type StopBuild } from "./LinePanel";
import { defaultDoorChannels, fullTiming, MODES, type Timing } from "./modes";
import { profileWith, vehicleById } from "./service";
import {
  beforeLanes,
  lineTiles,
  routeKey,
  type RouteSurroundings,
  type BrtLayout,
  type SavedStreetLine,
  unroutedParts,
} from "./saved";
import { type LaneEngineLoader, loadLaneEngine } from "../street-setup/lanes";

import type { StreetLineInput } from "../journey-planner/network";
import { AUTO_DEPOT, depotGates, lineVehicle } from "../depots/model";
import type { SavedDepot } from "../depots/types";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { DEFAULT_DELAYS } from "../street-setup/model";
import { publishPlaces } from "../naming/registry";
import { ToolPalette, type Tool } from "./ToolPalette";
import {
  buildOf,
  EMPTY_VIEW,
  HINTS,
  NO_DEPOTS,
  NO_JUNCTIONS,
  NO_LINES,
  NO_SETUPS,
  NO_SURROUNDINGS,
  numbered,
  stopPlaces,
} from "./streetEditorDefaults";
import { StreetConsoleMessages } from "./StreetConsoleMessages";
import { useStreetMapLayers } from "./useStreetMapLayers";
import { useStreetChecks } from "./useStreetChecks";
import { depotProblem, useStreetDepots } from "./useStreetDepots";
import { useStreetStops } from "./useStreetStops";
import { useStreetPicking } from "./useStreetPicking";
import { useStreetSaving } from "./useStreetSaving";
import { useStreetRoute } from "./useStreetRoute";
import { useStreetSurroundings } from "./useStreetSurroundings";
import type {
  CorridorTiles,
  DelayShares,
  DepotTripView,
  EngineLoader,
  JunctionTiming,
  LineView,
  RoutingRules,
  StreetEngine,
  TileFetcher,
  VehicleProfile,
} from "./types";
import { nearestTerminal } from "./summary";
import { ConsoleLine, type ConsoleKind, useMessageConsole } from "../../shell/messageConsole";
import { useCursorOwner } from "../../map/mapCursor";

interface Props {
  /** The map to draw on; `null` until the map has loaded. */
  map: MapLibreMap | null;
  /** Where the side panel renders; inline when `null`. */
  panel?: HTMLElement | null;
  /** Engine loader; tests inject a fake. */
  loadEngine?: EngineLoader;
  /** Street tile source; tests inject a fake. */
  fetchTile?: TileFetcher;
  /** The project's "Main roads and railways only" and Full tiles, whose main roads load in the background. */
  fetchMain?: () => Promise<CorridorTiles>;
  /** Told about the line after every change, so the journey planner can ride it. */
  onLineChange?: (line: StreetLineInput) => void;
  /**
   * The track topology last built in the railway tool (contracts/rail-topology.schema.json): the line
   * waits at its level crossings.
   */
  railTopology?: unknown;
  /**
   * The project's street rules (Project preferences): driving side, station grouping, detour warning and
   * the directness check.
   * They apply to every street line and take the place of the rules a line was saved with.
   */
  projectRules?: ProjectRules;
  /** The planner's street setups from the GIS tab (bus lanes, separation…), over OSM. */
  streetSetups?: readonly StreetSetup[];
  /** Loading areas of a stop the planner gave none (Project preferences `street.stop_loading_areas`). */
  defaultAreas?: number;
  /** The project's delays in traffic (Project preferences); the library's when absent. */
  delays?: DelayShares | null;
  /** The GIS tab's junction setups: lights, stop signs and priority crossings on the line add their waits. */
  junctions?: readonly JunctionSetup[];
  /** The expected waits at junctions (Project preferences, else the library's); absent: no junction waits. */
  junctionTiming?: JunctionTiming | null;
  /**
   * The project's values (Project preferences), for the vehicle's default door channels and the turning circle and
   * clearance of the swept path check (#292); absent: the library's.
   */
  prefs?: Record<string, number>;
  /**
   * The line saved with the project. Its saved route shows as it is and is routed again only when the planner
   * changes the line or recalculates an out-of-date route (a line saved before routes had a fingerprint is
   * routed again once the streets around it have loaded, and saved with one).
   */
  initial?: SavedStreetLine | null;
  /**
   * Whether the map moves onto the saved line when it opens (the planner picked it); false keeps the map where
   * it is (the tool opened again on a tab or tool switch).
   */
  frame?: boolean;
  /** Told once the map has moved onto the line (`frame`), so the line opened again later keeps the map. */
  onFramed?: () => void;
  /** Told about the line after every change the planner makes, so the project can save it. */
  onSave?: (line: SavedStreetLine) => void;
  /** Name for a new line (the project's other lines have theirs). */
  defaultName?: string;
  /** Colour of a new line (the next one no line uses). */
  defaultColor?: string;
  /** The project's other street lines, drawn faded under this one. */
  otherLines?: readonly SavedStreetLine[];
  /** Called with a saved line's id when the planner clicks it on the map (Select tool), to edit it instead. */
  onPickLine?: (id: string) => void;
  /** The list of the project's lines (switch, add, delete), shown at the top of the panel. */
  lineList?: React.ReactNode;
  /** The project's shared road depots; the line pulls out of and in to one of them through its gates. */
  depots?: readonly SavedDepot[];
  /**
   * The depot step's choice for this line with "Auto" (features/depots/fleetHomes.ts): the nearest depot that
   * passes every check and holds the line, keeping the one it has while that still does. Without it, the
   * closest depot the vehicle fits.
   */
  pickDepot?: (line: Omit<SavedStreetLine, "routedWith">) => Promise<string | null>;
  /** The map's New line: a new line in place of this one. */
  onNewLine?: () => void;
  /** The map's Suggest lines; absent, the project cannot suggest lines. */
  onSuggest?: () => void;
  /** Opens the depot tool (Create tab), to draw a depot. */
  onOpenDepots?: () => void;
  /** Lane engine for the swept path check; tests inject a fake. */
  loadLanes?: LaneEngineLoader;
}

/** The street rules a project sets in its preferences; a missing one keeps the line's own. */
export type ProjectRules = Partial<
  Pick<
    RoutingRules,
    | "traffic_side"
    | "grouping_distance_m"
    | "detour_warn_m"
    | "directness_warn_ratio"
    | "directness_min_m"
    | "stop_junction_clearance_m"
  >
>;

/**
 * Purpose: street line tool for bus, BRT, trolleybus and intercity bus (ADR-0029), laid out like the
 * line and track drawing mockup. Streets for the area on screen load automatically. The planner adds
 * points in order; the route follows legal streets and closes back to the first point. Points can be
 * dragged, inserted (click on the line), deleted, and promoted to stops or end stops; a depot adds
 * routed pull-out and pull-in runs. The routing rules come from the project preferences.
 * Side effects: adds layers, markers and handlers to the map while mounted; fetches street tiles.
 */
export function StreetLineEditor({
  map,
  panel = null,
  loadEngine = loadWasmEngine,
  fetchTile = fetchStreetTile,
  fetchMain = fetchMainTiles,
  onLineChange,
  railTopology = null,
  projectRules,
  streetSetups = NO_SETUPS,
  delays = null,
  junctions = NO_JUNCTIONS,
  junctionTiming = null,
  prefs,
  initial = null,
  frame = true,
  onFramed,
  onSave,
  defaultName,
  defaultColor,
  otherLines = NO_LINES,
  pickDepot,
  onPickLine,
  lineList = null,
  depots = NO_DEPOTS,
  onOpenDepots,
  onNewLine,
  onSuggest,
  defaultAreas = 1,
  loadLanes = loadLaneEngine,
}: Props) {
  const hoverOwner = useCursorOwner();
  const { t } = useI18n();
  const engine = useRef<StreetEngine | null>(null);
  // A saved route with a fingerprint opens as saved: the engine is given the line only when the planner changes
  // it or recalculates it (`hydrated`). A new line, or one saved before routes had a fingerprint, is routed by
  // the engine from the start, and so is a saved route with legs or depot runs not found: the streets that load
  // as it opens may complete it, and the fuller route is then saved for Tables, costs and the appraisal. A route
  // saved before routes were drawn in their lane is routed again too, and saved in its lane.
  const savedRoute0 =
    initial &&
    initial.view.points.length > 0 &&
    initial.routedWith &&
    !unroutedParts(initial.view) &&
    !beforeLanes(initial.view)
      ? initial
      : null;
  const hydrated = useRef(savedRoute0 === null);
  const [asSaved, setAsSaved] = useState(savedRoute0 !== null);
  // The saved line until it has been routed again; nothing is saved before that.
  const pending = useRef(savedRoute0 ? null : initial);
  // The line the editor opened with, also when its saved route is shown as saved (its vehicle and rules).
  const opened = useRef(initial);
  // Names the planner gave (or the naming rules chose), by point id; other points take the street's name.
  const named = useRef<Map<number, string>>(
    new Map((savedRoute0?.points ?? []).flatMap((p, i) => (p.name ? [[i + 1, p.name] as const] : []))),
  );
  // Facilities of stops by point id, saved with the points.
  const [stopFeatures, setStopFeatures] = useState<Record<number, string[]>>(() =>
    Object.fromEntries(
      (savedRoute0?.points ?? []).flatMap((p, i) => (p.features?.length ? [[i + 1, p.features]] : [])),
    ),
  );
  // Loading areas the planner gave the stops, by point id, saved with the points.
  const [stopAreas, setStopAreas] = useState<Record<number, number>>(() =>
    Object.fromEntries(
      (savedRoute0?.points ?? []).flatMap((p, i) => (p.loading_areas ? [[i + 1, p.loading_areas]] : [])),
    ),
  );
  // Length and kerb height the planner gave the stops, by point id, saved with the points.
  const [stopBuild, setStopBuild] = useState<Record<number, StopBuild>>(() =>
    Object.fromEntries(
      (savedRoute0?.points ?? []).flatMap((p, i) => (buildOf(p) ? [[i + 1, buildOf(p)!]] : [])),
    ),
  );
  // A saved line still to be routed again shows as saved until its streets have loaded, and cannot be changed
  // before: with the streets unavailable, the panel showed "No points yet" for a line of 62 points (B094).
  const [waiting, setWaiting] = useState(savedRoute0 === null && (initial?.points.length ?? 0) > 0);
  const [view, setView] = useState<LineView>(() =>
    savedRoute0
      ? numbered(savedRoute0.view)
      : initial && initial.points.length > 0
        ? numbered(initial.view)
        : EMPTY_VIEW,
  );
  const [ready, setReady] = useState(false);
  // Whether every street area under the line it opened with has loaded: before, a saved line is not routed
  // again on opening (B100).
  const allLineTiles = useRef<string[]>(initial ? lineTiles(initial) : []);
  const [lineLoaded, setLineLoaded] = useState(allLineTiles.current.length === 0);
  const [profile, setProfile] = useState<VehicleProfile | null>(null);
  const [rules, setRules] = useState<RoutingRules | null>(null);
  const [timing, setTiming] = useState<Timing>(fullTiming(initial?.timing));
  const [vehicle, setVehicle] = useState<string | null>(vehicleById(initial?.vehicle)?.id ?? null);
  const [lineName, setLineName] = useState(initial?.name ?? defaultName ?? tNow("street.defaultName"));
  // The planner's or an agent's notes on the line, kept with it on every save.
  const [lineNote, setLineNote] = useState<string | undefined>(initial?.note);
  // The line's own colour; absent (a line saved before lines had colours, no default given): its mode's.
  const [lineColor, setOwnColor] = useState<string | null>(initial?.color ?? defaultColor ?? null);
  const [brtLayout, setBrtLayout] = useState<BrtLayout>(initial?.brt ?? {});
  // Select and move in hand on opening a line, as in every Create tool; a new line starts with Add stop.
  const [tool, setTool] = useState<Tool>(initial ? "select" : "stop");
  // A new line keeps New line pressed on the map while it stays open, also once its first save gives it `initial`.
  const [wasNew] = useState(!initial);
  const [selected, setSelected] = useState<number | null>(null);
  const [depotStops, setDepotStops] = useState<{ out?: number; in?: number }>(() => {
    const d = savedRoute0?.depotStops;
    return {
      ...(d?.out !== undefined && { out: d.out + 1 }),
      ...(d?.in !== undefined && { in: d.in + 1 }),
    };
  });
  const [depotId, setDepotId] = useState<string | null>(initial?.depotId ?? null);
  // A new line takes the closest depot that fits its vehicle; a saved line keeps what it was saved with.
  const [depotAuto, setDepotAuto] = useState<boolean>(initial ? !!initial.depotAuto : true);
  const [showDepot, setShowDepot] = useState(true);
  const [showRoads, setShowRoads] = useState(false);
  const [showSwept, setShowSwept] = useState(false);
  const [status, setStatus] = useState<string | null>(tNow("street.starting"));
  const [error, setError] = useState<string | null>(null);
  // What the tool says (how a stop was named, a clash) goes to the message console.
  const { post } = useMessageConsole();
  const source = tNow("create.street");
  const setNote = useCallback(
    (text: string | null, kind: ConsoleKind = "suggestion") => {
      if (text) post(kind, source, text);
    },
    [post, source],
  );
  // Whether the streets around failed to load: the status then is an error, not news.
  const [statusFailed, setStatusFailed] = useState(false);

  // What the route depends on besides the line: as the props give it now, and as the engine last applied it.
  const sharedDepot = depotId ? (depots.find((d) => d.id === depotId) ?? null) : null;
  const gatesKey = depotId ? (sharedDepot ? JSON.stringify(depotGates(sharedDepot)) : "gone") : "";
  const setupsJson = JSON.stringify(streetSetups);
  // Lights are counted per junction, so their share of the traffic delay comes out of the main roads' delay.
  const lineDelays =
    junctionTiming && (delays || junctionTiming.signal_share > 0)
      ? {
          ...(delays ?? DEFAULT_DELAYS),
          mixed_traffic:
            (delays ?? DEFAULT_DELAYS).mixed_traffic *
            (1 - Math.min(1, Math.max(0, junctionTiming.signal_share))),
        }
      : delays;
  const delaysJson = lineDelays ? JSON.stringify(lineDelays) : "";
  const junctionsJson = JSON.stringify(junctions);
  const waitsJson = junctionTiming ? JSON.stringify(junctionTiming.waits) : "";
  const junctionsKey = waitsJson ? `${junctionsJson}|${waitsJson}` : "";
  const topologyText = railTopology ? JSON.stringify(railTopology) : "";
  const crossingsKey = useMemo(() => (topologyText ? hashText(topologyText) : ""), [topologyText]);
  const projectRulesKey = JSON.stringify(projectRules ?? {});
  const applied = useRef<RouteSurroundings>({ ...NO_SURROUNDINGS });
  const [routedAround, setRoutedAround] = useState<RouteSurroundings>(NO_SURROUNDINGS);
  const gatesNow = useRef(gatesKey);
  gatesNow.current = gatesKey;
  // Whether the saved route shown no longer matches what it depends on. A project rule the line was saved
  // before is not a change of the line: it opened as out of date, was routed again and saved without any
  // edit (B100: the directness check, added after the line was saved).
  const savedStale = (() => {
    if (!asSaved || !savedRoute0) return false;
    const key = (withJunctions: boolean) =>
      routeKey(
        {
          ...savedRoute0,
          rules: {
            ...savedRoute0.rules,
            ...Object.fromEntries(
              Object.entries(JSON.parse(projectRulesKey) as ProjectRules).filter(
                ([k]) => k in savedRoute0.rules,
              ),
            ),
          },
        },
        {
          setups: setupsJson,
          // Lights at junctions take their share out of the main roads' delay.
          delays: withJunctions ? delaysJson : delays ? JSON.stringify(delays) : "",
          gates: gatesKey,
          crossings: crossingsKey,
          ...(withJunctions && junctionsKey ? { junctions: junctionsKey } : {}),
        },
      );
    // A line saved before junction waits were part of the route is not out of date for them either: it was
    // routed again and saved on opening (Webtop retest, B100 again: Line 2 from v1 to v2 without an edit).
    return key(true) !== savedRoute0.routedWith && key(false) !== savedRoute0.routedWith;
  })();

  // The project's rules as the engine loads; later changes are applied by the effect below.
  const projectRulesNow = useRef(projectRules);
  projectRulesNow.current = projectRules;

  // Latest values for map and keyboard handlers registered once.
  const latest = useRef({ tool, view, selected });
  // Add stop makes the point it adds a stop with the stop naming below (set once that is made).
  const toStop = useRef<((id: number) => void) | null>(null);
  latest.current = { tool, view, selected };
  // The palette's Bus depot opens the shared depot editor when the workspace has one; otherwise it places
  // the line's own depot gate. The panel's "move depot" still places the line's own gate either way.
  const openDepots = useRef(onOpenDepots);
  openDepots.current = onOpenDepots;
  const pickTool = useCallback((t: Tool) => {
    if (t === "depot" && openDepots.current) openDepots.current();
    else setTool(t);
  }, []);
  const pickSelect = useCallback(() => setTool("select"), []);

  // The engine: loading it, giving it the saved line, applying each change, and routing a saved line again.
  const { run } = useStreetRoute({
    map,
    loadEngine,
    frame,
    onFramed,
    engine,
    savedRoute0,
    hydrated,
    pending,
    opened,
    named,
    projectRulesNow,
    gatesNow,
    applied,
    ready,
    lineLoaded,
    savedStale,
    setNote,
    setAsSaved,
    setView,
    setRoutedAround,
    setError,
    setProfile,
    setRules,
    setStatus,
    setWaiting,
    setStopFeatures,
    setStopAreas,
    setStopBuild,
    setDepotStops,
  });

  // The line's depot: a shared depot's gates, the dead runs from each depot, and the choice with Auto.
  const deadRuns = useStreetDepots({
    engine,
    ready,
    pending,
    applied,
    run,
    gatesKey,
    profile,
    vehicle,
    rules,
    timing,
    lineName,
    view,
    depots,
    depotId,
    setDepotId,
    depotAuto,
    pickDepot,
  });

  // What the route runs through: the street tiles, the GIS tab's setups and junctions, the delays in traffic,
  // the level crossings and the project's rules.
  const zoomedOut = useStreetSurroundings({
    map,
    engine,
    run,
    initial,
    fetchTile,
    fetchMain,
    applied,
    allLineTiles,
    profile,
    rules,
    setupsJson,
    delaysJson,
    junctionsKey,
    junctionsJson,
    waitsJson,
    topologyText,
    crossingsKey,
    projectRulesKey,
    setReady,
    setLineLoaded,
    setStatus,
    setStatusFailed,
    setRules,
  });

  const color = lineColor ?? (profile ? MODES[profile.mode].color : MODES.bus.color);
  const lineChanged = useRef(onLineChange);
  lineChanged.current = onLineChange;
  useEffect(() => {
    lineChanged.current?.({
      name: lineName,
      mode: profile?.mode ?? "bus",
      color,
      view,
      dwellS: timing.dwellS,
      headwayMin: timing.headwayMin,
      offPeakHeadwayMin: timing.offPeakHeadwayMin,
      firstMin: timing.firstMin,
      lastMin: timing.lastMin,
    });
  }, [
    view,
    lineName,
    profile?.mode,
    color,
    timing.dwellS,
    timing.headwayMin,
    timing.offPeakHeadwayMin,
    timing.firstMin,
    timing.lastMin,
  ]);
  const terminals = [...new Set(view.depot_trips.map((t) => t.stop))];
  const pick = (s: number | undefined, kind: DepotTripView["kind"]) =>
    s !== undefined && terminals.includes(s) ? s : nearestTerminal(view.depot_trips, kind);
  const shownDepot = { out: pick(depotStops.out, "pull_out"), in: pick(depotStops.in, "pull_in") };

  // The line, the other lines, the usable roads and the stop names on the map.
  useStreetMapLayers({
    map,
    rules,
    color,
    view,
    otherLines,
    showDepot,
    shownDepot,
    showRoads,
    engine,
    profile,
    ready,
    selected,
  });

  // The swept path check (#292) and what the last simulation replay found, as checks of the line.
  const { swept, sweptList, simulationList } = useStreetChecks({
    map,
    showSwept,
    profile,
    vehicle,
    view,
    prefs,
    trafficSide: rules?.traffic_side,
    streetSetups,
    setupsJson,
    fetchTile,
    loadLanes,
    ready,
    lineId: initial?.id,
  });

  // Map clicks, pulling a via point out of the line, the pointer, the point and depot markers, and the keyboard.
  useStreetPicking({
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
  });

  // Other tools see this line's stops, so a station drawn next to one takes its name.
  useEffect(() => publishPlaces("street", stopPlaces(view)), [view]);

  // Save what the planner changed, and a route that more streets complete.
  useStreetSaving({
    onSave,
    initial,
    savedRoute0,
    asSaved,
    routedAround,
    pending,
    projectRulesNow,
    engine,
    view,
    named,
    profile,
    rules,
    vehicle,
    timing,
    lineName,
    lineNote,
    lineColor,
    brtLayout,
    stopFeatures,
    stopAreas,
    stopBuild,
    depotId,
    depotAuto,
    depotStops,
    deadRuns,
  });

  // Naming a new stop and renaming a stop group.
  const { setKind, setPointName } = useStreetStops({
    map,
    run,
    latest,
    named,
    groupingM: rules?.grouping_distance_m,
    setNote,
  });
  // Add stop: the line's first and last stops are its end stops. The first stop is one; while the outbound trip is
  // drawn, a stop added at the end is the far one and the end stop it passes a plain stop. The way back starts with
  // a stop added after the far end stop that pairs with one up to it: near it (the grouping distance) and served
  // the other way, on the other kerb. From then on the far end stop stays, and the stops of the way back (a plain
  // stop already after the far end stop) are plain stops.
  toStop.current = (id) => {
    // A stop first (named as a via point made a stop is): only a stop keeps to its door side, so only its bearing
    // says which kerb it is on.
    setKind(id, "stop");
    const view = engine.current?.view();
    if (!view) return;
    const stops = view.points.filter((p) => p.kind !== "via");
    const at = stops.findIndex((p) => p.id === id);
    if (at < 0) return;
    const pairM = rules?.grouping_distance_m ?? 150;
    const added = stops[at]!;
    const pairs = (h: (typeof stops)[number]) =>
      distanceM(added.lonlat, h.lonlat) <= pairM &&
      added.bearing_deg !== null &&
      h.bearing_deg !== null &&
      Math.abs(((added.bearing_deg - h.bearing_deg + 540) % 360) - 180) > 90;
    // The far end stop: an end stop after the line's first stop.
    const far = stops.findLastIndex((p, i) => i > 0 && i < at && p.kind === "end_stop");
    const back = at === stops.length - 1 && far > 0 && (at > far + 1 || stops.slice(0, far + 1).some(pairs));
    if (back || (at !== 0 && at !== stops.length - 1)) return;
    const passed = stops.length < 3 ? undefined : at === 0 ? stops[1] : stops[stops.length - 2];
    run((e) => {
      let v = e.setKind(id, "end_stop");
      if (passed?.kind === "end_stop") v = e.setKind(passed.id, "stop");
      return v;
    });
  };

  const settings = (p: VehicleProfile, r: RoutingRules) => {
    setProfile(p);
    setRules(r);
    run((e) => e.setSettings(p, r));
  };

  const actions: PanelActions = {
    setName: setLineName,
    setNote: setLineNote,
    setColor: setOwnColor,
    setBrtLayout,
    setPointFeatures: (id, f) => setStopFeatures((m) => ({ ...m, [id]: f })),
    setPointAreas: (id, n) =>
      setStopAreas((m) => {
        const rest = { ...m };
        delete rest[id];
        return n === null ? rest : { ...rest, [id]: n };
      }),
    setPointBuild: (id, field, value) =>
      setStopBuild((m) => {
        const own: StopBuild = { ...m[id] };
        if (value === null) delete own[field];
        else own[field] = value;
        const rest = { ...m };
        delete rest[id];
        return Object.keys(own).length ? { ...rest, [id]: own } : rest;
      }),
    setMode: (m) => {
      if (!engine.current || !rules) return;
      setVehicle(null);
      settings(engine.current.defaultProfile(m), rules);
    },
    setVehicle: (id) => {
      const v = vehicleById(id);
      if (!engine.current || !profile || !rules) return;
      setVehicle(v?.id ?? null);
      const base = engine.current.defaultProfile(profile.mode);
      const keep = { battery_range_m: profile.battery_range_m, doors_both_sides: profile.doors_both_sides };
      settings(v ? profileWith({ ...base, ...keep }, v) : { ...base, ...keep }, rules);
    },
    setProfile: (p) => rules && settings(p, rules),
    setTiming,
    select: setSelected,
    setKind,
    switchSide: (id) => run((e) => e.switchSide(id)),
    movePoint: (id, to) => run((e) => e.movePoint(id, to)),
    setDesign: (id, design) => run((e) => e.setDesign(id, design)),
    sideCost: (id) => {
      const c = engine.current?.sideCost(id);
      return c === undefined || Number.isNaN(c) ? null : c;
    },
    setPointName,
    deletePoint: (id) => {
      run((e) => e.deletePoint(id));
      setSelected(null);
    },
    optimise: () => run((e) => e.optimise()),
    clear: () => {
      run((e) => e.clear());
      setSelected(null);
    },
    placeDepot: () => setTool("depot"),
    removeDepot: () => run((e) => e.clearDepot()),
    chooseDepot: (id) => {
      setDepotAuto(id === AUTO_DEPOT);
      if (id === AUTO_DEPOT) return;
      setDepotId(id);
      if (!id) run((e) => e.clearDepot());
    },
    setDepotStops,
    setShowDepot,
    setShowRoads,
    setShowSwept,
    showAt: (at) => map?.easeTo({ center: at, zoom: Math.max(map.getZoom(), 18) }),
  };

  const zoomNotice = zoomedOut && !ready ? t("street.zoomStreet") : zoomedOut ? t("street.zoomArea") : null;

  const vehicleLengthM = profile ? lineVehicle({ profile, vehicle }).length_m : 0;
  const sidePanel = profile && rules && (
    <LinePanel
      lineName={lineName}
      lineId={initial?.id ?? null}
      {...(lineNote ? { lineNote } : {})}
      lineColor={color}
      brtLayout={brtLayout}
      view={view}
      profile={profile}
      timing={timing}
      vehicle={vehicle}
      lineList={lineList}
      selected={selected}
      tool={tool}
      depotStops={shownDepot}
      depotId={depotId}
      depotAuto={depotAuto}
      depots={depots.map((d) => ({ id: d.id, name: d.name, problem: depotProblem(d, profile, vehicle) }))}
      vehicleLengthM={vehicleLengthM}
      doorChannelsDefault={defaultDoorChannels(profile.mode, vehicleLengthM, prefs)}
      showDepot={showDepot}
      showRoads={showRoads}
      swept={{ show: showSwept, busy: swept.busy, error: swept.error, checks: sweptList }}
      simulation={simulationList}
      crossingSource={railTopology ? t("street.drawingSource") : null}
      routeNotice={
        waiting ? (
          <ConsoleLine kind="system" source={source} text={t("street.waitingForStreets")} />
        ) : savedStale ? (
          <SavedResultNotice state="stale" onRecalculate={() => run((e) => e.view())} />
        ) : null
      }
      actions={actions}
      stopFeatures={stopFeatures}
      stopAreas={stopAreas}
      stopBuild={stopBuild}
      defaultAreas={defaultAreas}
    />
  );

  return (
    <>
      <ToolPalette
        map={map}
        mode={wasNew ? "new" : "line"}
        tool={tool}
        onTool={pickTool}
        onSelect={pickSelect}
        onNew={onNewLine ?? pickSelect}
        {...(onSuggest ? { onSuggest } : {})}
        onDepots={onOpenDepots ?? pickSelect}
      />
      <StreetConsoleMessages
        source={source}
        hint={t(HINTS[tool])}
        zoom={zoomNotice}
        status={zoomNotice ? null : status}
        statusFailed={statusFailed}
        error={error}
      />
      {panel ? sidePanel && createPortal(sidePanel, panel) : sidePanel}
    </>
  );
}
