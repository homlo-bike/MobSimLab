import { Marker, type Map as MapLibreMap, type MapMouseEvent } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { activeLanguage, tNow, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { hashText } from "../../projects/inputKey";
import { SavedResultNotice } from "../../projects/SavedResultNotice";
import { fetchMainTiles, fetchStreetTile, loadWasmEngine } from "./engine";
import { LinePanel, type PanelActions, type StopBuild } from "./LinePanel";
import {
  drawLine,
  drawOtherLines,
  drawRoads,
  drawStopNames,
  drawSwept,
  ensureLayers,
  HIT_LAYER,
  OTHERS_HIT_LAYER,
  removeLayers,
  setLineColor,
} from "./mapLayers";
import { depotElement, pointElement } from "./markers";
import { sidedLegs } from "./geojson";
import { STOP_RULES } from "../../map/stopRules";
import { useZoomAtLeast } from "../../map/useZoomAtLeast";
import { byTouch, hitBox, type MapPress, onMapPress } from "../../map/mapPress";
import { defaultDoorChannels, fullTiming, MODES, type Timing } from "./modes";
import { profileWith, vehicleById } from "./service";
import {
  beforeLanes,
  closedBySetups,
  keepRoutedLegs,
  lineBounds,
  lineTiles,
  routeKey,
  type RouteSurroundings,
  routesMore,
  type BrtLayout,
  type SavedPoint,
  type SavedStreetLine,
  streetLineColor,
  unroutedParts,
} from "./saved";
import { MIN_LOAD_ZOOM, tilesFor } from "./tiles";
import { sweptChecks, sweptFeatures, sweptInput, sweptTiles } from "./swept";
import {
  type LaneEngine,
  type LaneEngineLoader,
  loadLaneEngine,
  type SweptOutput,
} from "../street-setup/lanes";
import { sharedTile } from "../street-layout/cache";

/** Corridor tiles ("Main roads and railways only") loaded per round, after the tiles on screen. */
const MAIN_BATCH = 24;
import type { StreetLineInput } from "../journey-planner/network";
import {
  AUTO_DEPOT,
  closestDepot,
  depotFit,
  depotGates,
  depotRules,
  type FitProblem,
  lineVehicle,
} from "../depots/model";
import type { SavedDepot } from "../depots/types";
import type { JunctionSetup, StreetSetup } from "../street-setup/types";
import { DEFAULT_DELAYS } from "../street-setup/model";
import { basemapLabels, featuresFromLabels, preferTransitKind } from "../naming/labels";
import {
  describeChoice,
  describeClash,
  nameForNewPlace,
  type NamedPlace,
  renamePlace,
} from "../naming/names";
import { placesOtherThan, publishPlaces } from "../naming/registry";
import { ToolPalette, type Tool } from "./ToolPalette";
import { snappedOr } from "../other-projects/snap";
import type {
  CorridorTiles,
  DelayShares,
  DepotTripView,
  EngineLoader,
  JunctionTiming,
  JunctionWaits,
  LineView,
  LonLat,
  PointKind,
  RoutingRules,
  StreetEngine,
  TileFetcher,
  VehicleProfile,
} from "./types";
import { type Check, nearestTerminal } from "./summary";
import { planFindings, useSimulationFindings } from "../capacity/simulationFindings";
import { engineErrorText } from "../../i18n/engine";
import {
  ConsoleLine,
  type ConsoleKind,
  useConsoleMessage,
  useMessageConsole,
} from "../../shell/messageConsole";
import { typingKey } from "../../shell/typing";
import { MAP_CURSOR, setMapCursor, useCursorOwner, useMapCursor } from "../../map/mapCursor";

const EMPTY_VIEW: LineView = {
  points: [],
  legs: [],
  directions: [],
  station_groups: [],
  depot: null,
  depot_trips: [],
  issues: [],
  length_m: 0,
  time_s: 0,
  level_crossings: [],
  crossing_wait_s: 0,
};

/**
 * Purpose: a saved route with its points numbered 1, 2, 3… in order, as an engine that is given the points in
 * order numbers them, so the planner's first change applies to the same points once the engine holds the line.
 */
function numbered(view: LineView): LineView {
  const ids = new Map(view.points.map((p, i) => [p.id, i + 1]));
  const id = (n: number) => ids.get(n) ?? n;
  return {
    ...view,
    points: view.points.map((p, i) => ({ ...p, id: i + 1 })),
    legs: view.legs.map((l) => ({ ...l, from: id(l.from), to: id(l.to) })),
    directions: view.directions.map((d) => ({ ...d, stops: d.stops.map(id) })),
    station_groups: view.station_groups.map((g) => ({ ...g, stops: g.stops.map(id) })),
    depot_trips: view.depot_trips.map((t) => ({ ...t, stop: id(t.stop) })),
  };
}

const NO_SURROUNDINGS: RouteSurroundings = { setups: "", delays: "", gates: "", crossings: "" };

const HINTS: Record<Tool, MessageKey> = {
  select: "street.hint.select",
  add: "street.hint.add",
  depot: "street.hint.depot",
};

/** Purpose: the stops of a line as named places for stop naming and station groups. */
function stopPlaces(view: LineView): NamedPlace[] {
  return view.points
    .filter((p) => p.kind !== "via")
    .map((p) => ({ id: `street:${p.id}`, name: p.name, lonlat: p.lonlat }));
}

const NO_SETUPS: readonly StreetSetup[] = [];
const NO_JUNCTIONS: readonly JunctionSetup[] = [];
const NO_LINES: readonly SavedStreetLine[] = [];
const NO_DEPOTS: readonly SavedDepot[] = [];
/** The map layer of the project's depots (OtherModesLayer), which a click with the select or add tool picks from. */
const DEPOT_HIT_LAYER = "om-depot-fill";
/** The id the line being edited goes by among the lines drawn side by side. */
const OPEN_LINE = "\u0000open";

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
  // Select and move in hand on opening, as in every Create tool.
  const [tool, setTool] = useState<Tool>("select");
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
  latest.current = { tool, view, selected };
  // The palette's Bus depot opens the shared depot editor when the workspace has one; otherwise it places
  // the line's own depot gate. The panel's "move depot" still places the line's own gate either way.
  const openDepots = useRef(onOpenDepots);
  openDepots.current = onOpenDepots;
  const pickTool = useCallback((t: Tool) => {
    if (t === "depot" && openDepots.current) openDepots.current();
    else setTool(t);
  }, []);

  /**
   * Gives the engine the saved line, in order, with its names and depot: the route is worked out again. Output:
   * whether the engine numbered the points as the saved route shown (1, 2, 3…), so a change can follow.
   */
  const hydrate = useCallback(
    (e: StreetEngine): boolean => {
      hydrated.current = true;
      setAsSaved(false);
      const saved = savedRoute0;
      if (!saved) return true;
      let v = e.view();
      saved.points.forEach((p, i) => {
        v = e.insertPoint(i, p.lonlat, p.kind);
        const id = v.points[i]?.id;
        if (id !== undefined && p.name) v = e.setName(id, p.name);
        if (id !== undefined && p.design && p.design !== "curbside") v = e.setDesign(id, p.design);
      });
      if (saved.depot) v = e.setDepot(saved.depot);
      else if (gatesNow.current && gatesNow.current !== "gone") {
        const g = JSON.parse(gatesNow.current) as ReturnType<typeof depotGates>;
        v = e.setDepotGates(g.exits, g.entrances);
        applied.current.gates = gatesNow.current;
      }
      return v.points.every((p, i) => p.id === i + 1);
    },
    // The saved line is the one the editor opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the saved line is the one the editor opened with
    [],
  );

  /**
   * Applies `f` to the engine and shows the line it gives. `edit`: a change the planner makes (a saved line
   * shown as saved goes to the engine first); otherwise a setting the engine keeps, while a saved route shown
   * stays as it is.
   */
  const run = useCallback(
    (f: (e: StreetEngine) => LineView, edit = true) => {
      const e = engine.current;
      if (!e) return;
      // The saved line is not in the engine yet (its streets have not loaded): it stays shown as saved.
      if (pending.current && pending.current.points.length > 0) {
        if (edit) setNote(tNow("street.waitingForStreets"), "system");
        else f(e);
        return;
      }
      try {
        if (!hydrated.current) {
          if (!edit) {
            f(e);
            return;
          }
          if (!hydrate(e)) {
            // The engine numbered the points otherwise: show the line it routed; the change is not applied.
            setView(e.view());
            setRoutedAround({ ...applied.current });
            return;
          }
        }
        setView(f(e));
        // A change shows the line as the engine routes it now, no longer as saved.
        if (edit) setAsSaved(false);
        setRoutedAround({ ...applied.current });
        setError(null);
      } catch (err) {
        setError(engineErrorText(err));
      }
    },
    [hydrate, setNote],
  );

  useEffect(() => {
    let alive = true;
    loadEngine()
      .then((e) => {
        if (!alive) return e.dispose();
        // Streets, and the stops named after them, in the page's language where OSM has it (name:en).
        e.setLanguage?.(activeLanguage());
        engine.current = e;
        const saved = pending.current ?? opened.current;
        const p = saved?.profile ?? e.defaultProfile("bus");
        const r = { ...e.defaultRules(), ...saved?.rules, ...projectRulesNow.current };
        e.setSettings(p, r);
        setProfile(p);
        setRules(r);
        setStatus(null);
      })
      .catch((err) => setError(tNow("street.engineFailed", { error: engineErrorText(err) })));
    return () => {
      alive = false;
      engine.current?.dispose();
      engine.current = null;
    };
  }, [loadEngine]);

  // A saved line the planner picks opens with the map on it, close enough for its streets to load.
  const frameNow = useRef(frame);
  const framedNow = useRef(onFramed);
  framedNow.current = onFramed;
  useEffect(() => {
    const saved = pending.current;
    const b = saved && lineBounds(saved);
    if (!map || !b || !frameNow.current) return;
    map.fitBounds(
      [
        [b[0], b[1]],
        [b[2], b[3]],
      ],
      { padding: 60, duration: 0, maxZoom: 16 },
    );
    if (map.getZoom() < MIN_LOAD_ZOOM)
      map.jumpTo({ center: saved.points[0]?.lonlat ?? saved.depot!, zoom: MIN_LOAD_ZOOM });
    framedNow.current?.();
  }, [map]);

  // Once streets have loaded, route the saved points again, in order, with their kinds, names and depot.
  // Only once every street under the line has loaded: a point is placed on the nearest street there is, so with
  // some areas not loaded it moved to another street, up to 140 m, and the line was saved so (B100).
  useEffect(() => {
    const saved = pending.current;
    if (!ready || !lineLoaded || !saved || !engine.current) return;
    pending.current = null;
    setWaiting(false);
    run((e) => {
      let v = e.view();
      saved.points.forEach((p, i) => {
        v = e.insertPoint(i, p.lonlat, p.kind);
        const id = v.points[i]?.id;
        if (id !== undefined && p.name) {
          named.current.set(id, p.name);
          v = e.setName(id, p.name);
        }
        if (id !== undefined && p.features?.length) {
          const f = p.features;
          setStopFeatures((m) => ({ ...m, [id]: f }));
        }
        if (id !== undefined && p.loading_areas) {
          const n = p.loading_areas;
          setStopAreas((m) => ({ ...m, [id]: n }));
        }
        const b = buildOf(p);
        if (id !== undefined && b) setStopBuild((m) => ({ ...m, [id]: b }));
        if (id !== undefined && p.design && p.design !== "curbside") v = e.setDesign(id, p.design);
      });
      if (saved.depot) v = e.setDepot(saved.depot);
      const idAt = (i: number | undefined) => (i === undefined ? undefined : v.points[i]?.id);
      setDepotStops({ out: idAt(saved.depotStops.out), in: idAt(saved.depotStops.in) });
      // A leg whose streets are still missing keeps the route it was saved with, not a dashed straight line.
      return keepRoutedLegs(v, saved.view);
    });
  }, [ready, lineLoaded, run]);

  // A saved route out of date because the GIS tab's street layouts now close streets it drives along (the
  // planner chose "Save anyway" there), or closed them when it was saved: once its streets have loaded it is
  // routed again, so the closed legs show their warnings and the way they went as red dashes, and the route is
  // saved. Any other out-of-date route stays shown as saved, with its notice, until the planner recalculates it.
  const closuresChecked = useRef(false);
  useEffect(() => {
    const e = engine.current;
    if (!ready || !lineLoaded || !savedStale || hydrated.current || closuresChecked.current || !e) return;
    closuresChecked.current = true;
    try {
      if (!hydrate(e)) {
        setView(e.view());
        setRoutedAround({ ...applied.current });
        return;
      }
      const v = e.view();
      // Routed again when the layouts close its streets now, or closed them when it was saved (a layout
      // undone since: the detour it was saved with is gone).
      if (closedBySetups(v) || (savedRoute0 && closedBySetups(savedRoute0.view))) {
        setView(v);
        setRoutedAround({ ...applied.current });
      } else {
        // Nothing closed: the engine forgets the line again, so streets that load later do not route it
        // and save it (only float noise would change), and the saved route stays shown as saved.
        e.clear();
        hydrated.current = false;
        setAsSaved(true);
      }
    } catch (err) {
      setError(engineErrorText(err));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the saved line is the one the editor opened with
  }, [ready, lineLoaded, savedStale, hydrate]);

  // A shared depot: the depot runs start at its exit gates and end at its entrance gates, again whenever
  // the depot's gates change. A depot deleted from the project leaves the line without depot runs.
  useEffect(() => {
    if (!ready || pending.current || !gatesKey) return;
    applied.current.gates = gatesKey;
    if (gatesKey === "gone") run((e) => e.clearDepot(), false);
    else {
      const g = JSON.parse(gatesKey) as ReturnType<typeof depotGates>;
      run((e) => e.setDepotGates(g.exits, g.entrances), false);
    }
  }, [gatesKey, ready, run]);

  // The dead run on the streets from each depot the line's vehicle fits, for the depot step to choose the line's
  // depot by (a depot near in a straight line can be far by road). Again when the line, its terminals' streets
  // or the depots change.
  const deadRuns = useMemo(() => {
    const e = engine.current;
    if (!ready || !profile || !e?.depotDeadRuns || !view.points.some((p) => p.kind !== "via")) return [];
    const fit = depots
      .filter((d) => depotFit(d, { profile, vehicle }) === null)
      .map((d) => ({ id: d.id, exits: depotGates(d).exits }))
      .filter((d) => d.exits.length > 0);
    if (!fit.length) return [];
    const runs = e.depotDeadRuns(fit);
    return fit.flatMap((d, i) => {
      const m = runs[i]?.length_m;
      return typeof m === "number" ? [{ depot: d.id, exits: d.exits, m: Math.round(m) }] : [];
    });
  }, [ready, profile, vehicle, depots, view]);

  // "Auto": the depot step's choice (every check, room, the shortest dead run, keeping the line's depot while
  // it has room); without the step, the closest depot the line's vehicle fits, to its first end stop.
  const closest = useMemo(() => {
    if (!depotAuto || !profile) return null;
    const from = (view.points.find((p) => p.kind === "end_stop") ?? view.points[0])?.lonlat;
    if (!from) return null;
    return closestDepot(
      depots.filter((d) => depotFit(d, { profile, vehicle }) === null),
      from,
    );
  }, [depotAuto, profile, vehicle, depots, view.points]);
  const [stepPick, setStepPick] = useState<{ key: string; id: string | null } | null>(null);
  const pickInput =
    depotAuto && profile && rules && pickDepot
      ? {
          name: lineName,
          profile,
          vehicle,
          rules,
          timing,
          points: view.points.map((p) => ({ lonlat: p.lonlat, kind: p.kind, name: null })),
          depot: null,
          depotId,
          depotAuto: true,
          depotStops: {},
          view,
          ...(deadRuns.length ? { deadRuns } : {}),
        }
      : null;
  // The step reads the line's vehicles (its timetable) and terminals, and the depots.
  const pickKey = pickInput
    ? JSON.stringify([
        profile?.mode,
        profile?.length_m,
        vehicle,
        timing,
        view.points.filter((p) => p.kind === "end_stop").map((p) => p.lonlat),
        view.points.length > 1,
        depots,
        deadRuns,
      ])
    : null;
  const pickNow = useRef(pickInput);
  pickNow.current = pickInput;
  useEffect(() => {
    if (!pickKey || !pickDepot || !pickNow.current) return;
    let live = true;
    pickDepot(pickNow.current)
      .then((id) => live && setStepPick({ key: pickKey, id }))
      .catch(() => live && setStepPick({ key: pickKey, id: closest }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key holds what the step reads
  }, [pickKey]);
  // Until the step answers, the line keeps the depot it has (no back and forth with the closest one).
  const autoPick = pickDepot ? (stepPick ? stepPick.id : depotId) : closest;
  useEffect(() => {
    if (!depotAuto || !profile || autoPick === depotId) return;
    if (autoPick === null && view.points.length === 0) return;
    setDepotId(autoPick);
    if (autoPick === null) run((e) => e.clearDepot(), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the pick; `depotId` is what it changes
  }, [autoPick, depotAuto]);

  // Street setups from the GIS tab: bus lanes and separation change running times and checks.
  useEffect(() => {
    if (!profile) return;
    applied.current.setups = setupsJson;
    run((e) => e.setStreetSetups(JSON.parse(setupsJson) as StreetSetup[]), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [setupsJson, profile !== null, run]);

  // The project's delays in traffic: running times on main roads and in painted bus lanes.
  useEffect(() => {
    if (!profile || !delaysJson) return;
    applied.current.delays = delaysJson;
    run(
      (e) => (e.setDelayShares ? e.setDelayShares(JSON.parse(delaysJson) as DelayShares) : e.view()),
      false,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [delaysJson, profile !== null, run]);

  // Junctions from the GIS tab and the waits at them: lights, stop signs and zebras on the line add to its times.
  useEffect(() => {
    if (!profile || !junctionsKey) return;
    applied.current.junctions = junctionsKey;
    run((e) => {
      if (e.setJunctionWaits) e.setJunctionWaits(JSON.parse(waitsJson) as JunctionWaits);
      return e.setJunctions ? e.setJunctions(JSON.parse(junctionsJson) as JunctionSetup[]) : e.view();
    }, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [junctionsKey, profile !== null, run]);

  // Streets: load the tiles on screen whenever the map stops moving, then rebuild once per batch.
  const tiles = useRef(new Set<string>());
  // The tiles under a saved line, loaded with the first view whatever the zoom: routing it again needs all of
  // its streets, not only those on screen.
  const lineTileKeys = useRef<string[]>(initial ? lineTiles(initial) : []);
  const [zoomedOut, setZoomedOut] = useState(false);
  useEffect(() => {
    if (!map || !profile) return;
    let busy = false;
    let again = false;
    let stopped = false;
    // Corridor tiles still to load in the background; `light` for the tiles of Full polygons, of which only the
    // main roads are wanted until the map shows them.
    let mainQueue: { key: string; light: boolean }[] | null = null;
    const lightDone = new Set<string>();
    const load = async () => {
      const e = engine.current;
      if (!e || stopped) return;
      if (busy) {
        again = true;
        return;
      }
      const tooFar = map.getZoom() < MIN_LOAD_ZOOM;
      setZoomedOut(tooFar);
      const line = lineTileKeys.current;
      lineTileKeys.current = [];
      const b = map.getBounds();
      const onScreen = tooFar
        ? []
        : tilesFor([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]).map(([x, y]) => `${x}/${y}`);
      // Then, a batch at a time, the light tiles of the corridors drawn at "Main roads and railways only" and the
      // main roads of the towns between them.
      if (mainQueue === null) {
        busy = true;
        const c = await fetchMain();
        mainQueue = [
          ...c.main.map((key) => ({ key, light: false })),
          ...c.full.map((key) => ({ key, light: true })),
        ];
        busy = false;
        if (stopped || engine.current !== e) return;
      }
      const near = [...new Set([...line, ...onScreen])].filter((k) => !tiles.current.has(k));
      const pending = (t: { key: string; light: boolean }) =>
        !tiles.current.has(t.key) && !near.includes(t.key) && !(t.light && lightDone.has(t.key));
      const corridor = mainQueue.filter(pending).slice(0, MAIN_BATCH);
      mainQueue = mainQueue.filter((t) => pending(t) && !corridor.includes(t));
      const want = [...near.map((key) => ({ key, light: false })), ...corridor];
      if (mainQueue.length) again = true;
      if (!want.length) {
        if (again) {
          again = false;
          void load();
        }
        return;
      }
      busy = true;
      const done = (t: { key: string; light: boolean }) => (t.light ? lightDone : tiles.current);
      want.forEach((t) => done(t).add(t.key));
      // The count of areas loaded so far, so a slow load shows it is moving rather than stuck.
      let arrived = 0;
      const progress = () => setStatus(`${tNow("street.loading")} ${arrived}/${want.length}`);
      progress();
      setStatusFailed(false);
      const got = await Promise.allSettled(
        want.map((t) => {
          const [x, y] = t.key.split("/").map(Number);
          const p = t.light ? fetchTile(x!, y!, true) : fetchTile(x!, y!);
          return p.finally(() => {
            arrived++;
            if (!stopped) progress();
          });
        }),
      );
      busy = false;
      if (stopped || engine.current !== e) {
        want.forEach((t) => done(t).delete(t.key));
        return;
      }
      let added = 0;
      let failed = 0;
      let reason: string | null = null;
      got.forEach((r, i) => {
        try {
          if (r.status === "rejected") throw r.reason;
          e.addOsm(r.value);
          added++;
        } catch (err) {
          done(want[i]!).delete(want[i]!.key);
          failed++;
          reason ??= err instanceof Error ? err.message : null;
        }
      });
      if (added) run((eng) => keepRoutedLegs(eng.rebuild(), initial?.view), false);
      setReady(e.ready());
      setLineLoaded(allLineTiles.current.every((k) => tiles.current.has(k)));
      setStatus(failed ? `${reason ?? tNow("rail.streetsFailed")} ${tNow("rail.moveMap")}` : null);
      setStatusFailed(failed > 0);
      if (again) {
        again = false;
        void load();
      }
    };
    const onMove = () => void load();
    map.on("moveend", onMove);
    void load();
    return () => {
      stopped = true;
      map.off("moveend", onMove);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the tiles load per map and once the profile exists; `initial` is the line the editor opened with
  }, [map, profile !== null, fetchTile, fetchMain, run]);

  // Level crossings: from the railway tool's drawing, with the service its topology assumes.
  useEffect(() => {
    if (!profile) return;
    applied.current.crossings = crossingsKey;
    run((e) => e.setLevelCrossings(topologyText, ""), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the profile first exists, not on each change of it
  }, [profile !== null, topologyText, crossingsKey, run]);

  // The project's street rules, again whenever they change in the project preferences.
  useEffect(() => {
    if (!profile || !rules) return;
    const r = { ...rules, ...(JSON.parse(projectRulesKey) as ProjectRules) };
    if (JSON.stringify(r) === JSON.stringify(rules)) return;
    setRules(r);
    run((e) => e.setSettings(profile, r), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the project's rules change; the effect itself sets `rules`
  }, [projectRulesKey, profile !== null, rules !== null, run]);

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

  // Layers live as long as the editor, the map and the driving side.
  useEffect(() => {
    if (!map || !rules) return;
    ensureLayers(map, MODES.bus.color, rules.traffic_side);
    return () => removeLayers(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the driving side of the rules is read
  }, [map, rules?.traffic_side]);

  useEffect(() => {
    if (map && map.getSource("sl-legs")) setLineColor(map, color);
  }, [map, color, rules?.traffic_side]);

  // The line and the others, side by side where they share a lane.
  const sided = useMemo(
    () =>
      sidedLegs([
        { id: OPEN_LINE, view },
        ...otherLines.map((l, i) => ({ id: l.id ?? `other-${i}`, view: l.view })),
      ]),
    [view, otherLines],
  );

  useEffect(() => {
    if (map && map.getSource("sl-legs"))
      drawLine(map, view, showDepot ? shownDepot : null, sided.get(OPEN_LINE));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shownDepot` is compared by its two stops
  }, [map, view, sided, showDepot, shownDepot.out, shownDepot.in, rules?.traffic_side]);

  useEffect(() => {
    if (map && map.getSource("sl-others"))
      drawOtherLines(
        map,
        otherLines.map((l, i) => ({
          view: l.view,
          color: streetLineColor(l),
          id: l.id,
          legs: sided.get(l.id ?? `other-${i}`),
        })),
      );
  }, [map, otherLines, sided, rules?.traffic_side]);

  useEffect(() => {
    if (map && map.getSource("sl-roads"))
      drawRoads(map, showRoads && engine.current ? engine.current.usableRoads() : null);
  }, [map, profile, ready, showRoads, rules?.traffic_side]);

  // The swept path of the line's vehicle at its turns and stops (#292), worked out by the lane engine on the street
  // tiles under the route when the planner turns it on, and again shortly after the line changes.
  const [swept, setSwept] = useState<{ out: SweptOutput | null; busy: boolean; error: string | null }>({
    out: null,
    busy: false,
    error: null,
  });
  const lanes = useRef<Promise<LaneEngine | null> | null>(null);
  const laneTiles = useRef(new Set<string>());
  useEffect(
    () => () => {
      void lanes.current?.then((e) => e?.dispose()).catch(() => {});
    },
    [],
  );
  const sweptJob = useMemo(() => {
    if (!showSwept || !profile || view.legs.length === 0) return null;
    const input = sweptInput(view, lineVehicle({ profile, vehicle }), depotRules(prefs));
    return { input, tiles: sweptTiles(view), key: JSON.stringify(input) };
  }, [showSwept, profile, vehicle, view, prefs]);
  const sweptKey = sweptJob?.key ?? null;
  const side = rules?.traffic_side ?? "right";
  useEffect(() => {
    if (!sweptJob) {
      setSwept({ out: null, busy: false, error: null });
      return;
    }
    let alive = true;
    setSwept((s) => ({ ...s, busy: true, error: null }));
    const timer = setTimeout(() => {
      void (async () => {
        try {
          lanes.current ??= loadLanes();
          const e = await lanes.current;
          if (!e) throw new Error("this browser cannot run the lane engine");
          await Promise.all(
            sweptJob.tiles
              .filter((k) => !laneTiles.current.has(k))
              .map(async (k) => {
                const [x, y] = k.split("/").map(Number);
                e.addTile(k, await sharedTile(fetchTile, x!, y!));
                laneTiles.current.add(k);
              }),
          );
          const out = await e.swept(sweptJob.tiles, streetSetups, side, sweptJob.input);
          if (alive) setSwept({ out, busy: false, error: null });
        } catch (err) {
          if (alive) setSwept({ out: null, busy: false, error: engineErrorText(err) });
        }
      })();
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sweptKey` stands for the job; the setups by their JSON
  }, [sweptKey, setupsJson, side, fetchTile, loadLanes]);
  // What the last simulation replay found about this line (by its saved id), as warnings of the plan.
  const findings = useSimulationFindings();
  const simulationList = useMemo<Check[]>(
    () =>
      initial?.id
        ? planFindings(findings, `street:${initial.id}`, t).map((f) => ({
            sev: "warn",
            text: f.text,
            detail: f.detail,
            ...(f.at ? { at: f.at } : {}),
          }))
        : [],
    [findings, initial?.id, t],
  );
  const sweptList = useMemo(
    () => (swept.out ? sweptChecks(swept.out, view, t) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stop names of the view
    [swept.out, view.points, t],
  );
  useEffect(() => {
    if (map && map.getSource("sl-swept")) drawSwept(map, swept.out ? sweptFeatures(swept.out) : null);
  }, [map, swept.out, ready, rules?.traffic_side]);

  // The depots and whether the line's vehicle fits each, for map clicks handled by a listener registered once.
  const latestDepots = useRef({
    find: (id: string) => depots.find((d) => d.id === id),
    fit: (d: SavedDepot): FitProblem => (profile ? depotFit(d, { profile, vehicle }) : null),
  });
  latestDepots.current = {
    find: (id: string) => depots.find((d) => d.id === id),
    fit: (d: SavedDepot): FitProblem => (profile ? depotFit(d, { profile, vehicle }) : null),
  };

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
      if ((t === "select" || t === "add") && map.getLayer(DEPOT_HIT_LAYER)) {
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
      } else if (t === "add") {
        const box = hitBox(ev, 6);
        const hits = map.getLayer(HIT_LAYER) ? map.queryRenderedFeatures(box, { layers: [HIT_LAYER] }) : [];
        const hit = hits[0]?.properties?.index;
        const seq = hit === undefined ? v.points.length : Number(hit) + 1;
        // Close to a stop or station of another project shown on the map: onto it.
        const placed = snappedOr(map, at);
        run((e) => e.insertPoint(seq, placed, "via"));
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
      const { x, y } = ev.point;
      const over = layers.length
        ? map.queryRenderedFeatures(
            [
              [x - 3, y - 3],
              [x + 3, y + 3],
            ],
            { layers },
          ).length > 0
        : false;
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
  }, [map, run, setNote, hoverOwner]);

  useMapCursor(map, "tool", tool === "add" || tool === "depot" ? MAP_CURSOR.pin : null);

  // Stop names as map labels (map/stopRules): a stop group is named once, at its first stop.
  useEffect(() => {
    if (!map || !map.getSource("sl-stop-names")) return;
    const firstOfGroup = new Map<number, string>();
    for (const g of view.station_groups) if (g.stops[0] !== undefined) firstOfGroup.set(g.stops[0], g.name);
    const grouped = new Set(view.station_groups.flatMap((g) => g.stops));
    drawStopNames(
      map,
      view.points.flatMap((p) => {
        const name = p.kind === "via" ? null : grouped.has(p.id) ? firstOfGroup.get(p.id) : p.name;
        return name ? [{ lonlat: p.lonlat, name, selected: p.id === selected }] : [];
      }),
    );
  }, [map, view, selected]);

  // Markers for points and the depot, rebuilt on every change: small dots when zoomed out (map/stopRules).
  const full = useZoomAtLeast(map, STOP_RULES.bus.dot);
  useEffect(() => {
    if (!map) return;
    const draggable = tool === "select" || tool === "add";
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
  }, [map, view, selected, color, tool, run, depotId, full]);

  // Keyboard: V, P and D pick tools; Delete removes the selected point; Escape stops what is going on.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (typingKey(ev)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const sel = latest.current.selected;
      const key = ev.key.toLowerCase();
      if (key === "v") setTool("select");
      else if (key === "p") setTool("add");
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
  }, [run, pickTool]);

  // Other tools see this line's stops, so a station drawn next to one takes its name.
  useEffect(() => publishPlaces("street", stopPlaces(view)), [view]);

  const groupingM = rules?.grouping_distance_m;

  /** Purpose: name a point (empty: the street's name again) and remember it for saving. */
  const nameIt = (e: StreetEngine, id: number, name: string) => {
    if (name.trim()) named.current.set(id, name);
    else named.current.delete(id);
    return e.setName(id, name);
  };

  // Save what the planner changed: points, kinds, names, depot, settings and timing. The route goes along
  // for the journey planner, but routing again on its own (new streets loaded) is not a change to save.
  const saveTo = useRef(onSave);
  saveTo.current = onSave;
  const drawn = useRef(initial !== null);
  const latestView = useRef(view);
  latestView.current = view;
  const ids = new Map(view.points.map((p, i) => [p.id, i]));
  // The short turns with the route between their two stops, as the engine routes it on the streets loaded (the
  // route saved before while it cannot).
  const routedTiming = useMemo(() => {
    const e = engine.current;
    if (!timing.shortTurns?.length) return timing;
    const shortTurns = timing.shortTurns.map((s) => {
      const from = view.points[s.turnAt]?.id;
      const to = view.points[s.backFrom]?.id;
      const leg = e?.turnLeg && from !== undefined && to !== undefined ? e.turnLeg(from, to) : null;
      if (!leg) return s;
      return {
        ...s,
        route: {
          coords: leg.coords,
          length_m: Math.round(leg.length_m),
          time_s: Math.round(leg.time_s),
          status: leg.status,
          ...(leg.status !== "ok" ? { message: leg.message, message_msg: leg.message_msg ?? null } : {}),
        },
      };
    });
    return { ...timing, shortTurns };
  }, [timing, view]);
  const drawnNow: Omit<SavedStreetLine, "view" | "routedWith"> | null =
    profile && rules
      ? {
          name: lineName,
          ...(lineNote ? { note: lineNote } : {}),
          ...(lineColor ? { color: lineColor } : {}),
          ...(profile.mode === "brt" && Object.keys(brtLayout).length ? { brt: brtLayout } : {}),
          profile,
          vehicle,
          rules,
          timing: routedTiming,
          points: view.points.map((p) => ({
            lonlat: p.lonlat,
            kind: p.kind,
            name: named.current.get(p.id) ?? null,
            ...(p.kind !== "via" && stopFeatures[p.id]?.length ? { features: stopFeatures[p.id] } : {}),
            ...(p.kind !== "via" && p.design === "bay" ? { design: p.design } : {}),
            ...(p.kind !== "via" && stopAreas[p.id] ? { loading_areas: stopAreas[p.id] } : {}),
            ...(p.kind !== "via" ? stopBuild[p.id] : {}),
          })),
          depot: depotId ? null : view.depot,
          ...(depotId ? { depotId } : {}),
          ...(depotAuto ? { depotAuto: true } : {}),
          depotStops: {
            ...(depotStops.out !== undefined && ids.has(depotStops.out) && { out: ids.get(depotStops.out) }),
            ...(depotStops.in !== undefined && ids.has(depotStops.in) && { in: ids.get(depotStops.in) }),
          },
          ...(deadRuns.length ? { deadRuns } : {}),
        }
      : null;
  // The route goes with the fingerprint of what it was worked out from: as saved while the saved route shows.
  const saved: Omit<SavedStreetLine, "view"> | null = drawnNow && {
    ...drawnNow,
    routedWith: asSaved && savedRoute0 ? savedRoute0.routedWith : routeKey(drawnNow, routedAround),
  };
  const savedKey = saved && pending.current === null ? JSON.stringify(saved) : null;
  const lastKey = useRef<string | null>(null);
  // The line as it opened, without the fingerprint of its route, until the first save since opening.
  const openedAs = useRef<Omit<SavedStreetLine, "view"> | null>(null);
  // The route as last saved; streets that load later and find more of it save it again.
  const savedRoute = useRef(initial?.view ?? null);
  useEffect(() => {
    if (!savedKey || savedKey === lastKey.current) return;
    const first = lastKey.current === null;
    lastKey.current = savedKey;
    const line = JSON.parse(savedKey) as Omit<SavedStreetLine, "view">;
    drawn.current ||= line.points.length > 0 || line.depot !== null || !!line.depotId;
    // The line without its route's fingerprint and the rules the project sets, which apply to every line, replace
    // the line's own value or the engine's default, and may arrive after the line opened: neither is a change of
    // the line (Webtop retest 14 Dec: the engine's default stop_junction_clearance_m gave way to the project's).
    const content = (l: Omit<SavedStreetLine, "view">) =>
      JSON.stringify({
        ...l,
        rules: Object.fromEntries(
          Object.entries(l.rules).filter(([k]) => !(k in (projectRulesNow.current ?? {}))),
        ),
        routedWith: null,
        // Worked out again from the streets loaded: saved with the line, but not a change of it.
        deadRuns: null,
      });
    // Opening the tool is not a change; the first state after opening is only saved for a new drawing, for a
    // line that was never routed (one made from an imported GTFS route), or for a line saved before routes had
    // a fingerprint (routed again on opening, and saved so it opens as saved from then on). A line saved before
    // routes were drawn in their lane is drawn in its lane on opening but saved only with the planner's first
    // change (O17, Homlo 14 Dec: "Save only on my first edit").
    if (first && initial !== null && initial.view.points.length > 0 && initial.routedWith) {
      openedAs.current = line;
      return;
    }
    // Routed again as the streets around it load, or given the project's rules, with nothing of the line itself
    // changed, is not a change either: a fuller route is saved by the effect below (O17: opening Line 2 saved it,
    // v1 to v2, with the project's new stop_junction_clearance_m).
    if (openedAs.current && content(line) === content(openedAs.current)) return;
    openedAs.current = null;
    if (drawn.current) {
      savedRoute.current = latestView.current;
      saveTo.current?.({ ...line, view: latestView.current });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saved when the line's content changes; `initial` is the line the editor opened with
  }, [savedKey]);

  // Tables, costs and the appraisal read the saved route, so a route that more streets complete is saved
  // too, not only the planner's changes. A route with parts still missing never replaces a fuller one.
  useEffect(() => {
    const before = savedRoute.current;
    const better = before && routesMore(view, before);
    if (!lastKey.current || lastKey.current !== savedKey || !better) return;
    savedRoute.current = view;
    saveTo.current?.({ ...(JSON.parse(lastKey.current) as Omit<SavedStreetLine, "view">), view });
  }, [view, savedKey]);

  /** A via point that becomes a stop joins a stop nearby, or is named after what is around it. */
  const setKind = (id: number, kind: PointKind) =>
    run((e) => {
      const was = latest.current.view.points.find((p) => p.id === id)?.kind;
      let v = e.setKind(id, kind);
      const p = v.points.find((q) => q.id === id);
      if (was !== "via" || kind === "via" || !p) return v;
      const places = [...placesOtherThan("street"), ...stopPlaces(v).filter((q) => q.id !== `street:${id}`)];
      const features = preferTransitKind(featuresFromLabels(basemapLabels(map, p.lonlat), p.lonlat), "bus");
      const choice = nameForNewPlace(p.lonlat, {
        places,
        features,
        fallback: p.name,
        radiusM: groupingM,
        language: activeLanguage(),
      });
      if (choice.name !== p.name) v = nameIt(e, id, choice.name);
      setNote(describeChoice(choice, "stop"));
      return v;
    });

  /** Renaming a stop renames its whole station group; a name used farther away gets a number. */
  const setPointName = (id: number, name: string) =>
    run((e) => {
      const v0 = latest.current.view;
      if (!name.trim() || v0.points.find((p) => p.id === id)?.kind === "via") return nameIt(e, id, name);
      const r = renamePlace(
        `street:${id}`,
        name,
        [...placesOtherThan("street"), ...stopPlaces(v0)],
        groupingM,
      );
      let v = v0;
      for (const m of r.members) if (m.startsWith("street:")) v = nameIt(e, Number(m.slice(7)), r.name);
      setNote(describeClash(r, groupingM), "warning");
      return v;
    });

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
      depots={depots.map((d) => ({ id: d.id, name: d.name, problem: depotFit(d, { profile, vehicle }) }))}
      vehicleLengthM={lineVehicle({ profile, vehicle }).length_m}
      doorChannelsDefault={defaultDoorChannels(
        profile.mode,
        lineVehicle({ profile, vehicle }).length_m,
        prefs,
      )}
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
      <ToolPalette map={map} tool={tool} onTool={pickTool} />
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

/**
 * Purpose: send what the street line tool shows while it holds (the hint for the tool, zoom in to load streets,
 * the engine starting or streets loading, streets that failed to load, an error) to the message console when it
 * changes.
 */
function StreetConsoleMessages({
  source,
  hint,
  zoom,
  status,
  statusFailed,
  error,
}: {
  source: string;
  hint: string;
  zoom: string | null;
  status: string | null;
  statusFailed: boolean;
  error: string | null;
}) {
  useConsoleMessage("tool", source, hint);
  useConsoleMessage("suggestion", source, zoom);
  useConsoleMessage("system", source, statusFailed ? null : status);
  useConsoleMessage("error", source, statusFailed ? status : null);
  useConsoleMessage("error", source, error);
  return null;
}

/** Purpose: a saved stop's length and kerb height, or null when the planner set neither. */
function buildOf(p: SavedPoint): StopBuild | null {
  const b: StopBuild = {
    ...(p.length_m !== undefined ? { length_m: p.length_m } : {}),
    ...(p.kerb_height_mm !== undefined ? { kerb_height_mm: p.kerb_height_mm } : {}),
  };
  return Object.keys(b).length ? b : null;
}
