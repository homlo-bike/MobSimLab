import { Marker, type Map as MapLibreMap, type MapMouseEvent } from "maplibre-gl";
import { ConsoleBusy } from "../../shell/JobProgress";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEngineText, engineErrorText } from "../../i18n/engine";
import { tNow, useI18n } from "../../i18n/i18n";
import { type AllDayFeed, GtfsSection } from "../gtfs/GtfsSection";
import { feedTimetable } from "../gtfs/toLines";
import type { GtfsEngineLoader, GtfsFeed, GtfsNetworkDoc } from "../gtfs/types";
import { useAnswer } from "../../shell/useAnswer";
import { loadWasmPlanner } from "./engine";
import {
  fetchGroundHeights,
  fetchHeightsByKey,
  type HeightFetcher,
  missingStopPoints,
  withStopHeights,
} from "./heights";
import { clock, duration, minutes, part, PARTS, parseClock } from "./format";
import type { DemandZone } from "../../kits/ZoneEditor";
import { drawJourney, drawNetwork, drawZones, ensureLayers, removeLayers } from "./mapLayers";
import {
  mergeTimetables,
  pluginLineTimetable,
  prefixTimetable,
  type PluginLineInput,
  projectServiceDay,
  streetHeadways,
  streetLineTimetable,
  type StreetLineInput,
} from "./network";
import { ProfileChart } from "./ProfileChart";
import { NO_RIDE_SOURCES, railLinkLines, ridePath, trackLayerLines, type RideSources } from "./rides";
import { changeWalks, useParkRoutes, useStreetWalks, walkLegPath } from "./walks";
import { drawnStops, journeyFare, withStopFacts } from "./stations";
import { parkValuesFrom, type ParkValues } from "./projectSettings";
import type { SchematicNetwork } from "../schematic/lines";
import type { SchematicDoc } from "../schematic/common";
import type { FaresDoc } from "../fares/model";
import { fmtFare } from "../fares/FareTables";
import { fetchWalkTile, loadWalkEngine } from "../street-lines/engine";
import type { WalkEngineLoader, WalkTileFetcher } from "../walk/types";
import { loadRailEngine } from "../railways/engine";
import type { Network, RailEngineLoader } from "../railways/types";
import type { LineView } from "../street-lines/types";
import type {
  Journey,
  Leg,
  LonLat,
  NetworkSummary,
  ParkMode,
  Plan,
  PlannerEngine,
  PlannerLoader,
  ProfilePoint,
  Settings,
  TimeMode,
  Timetable,
} from "./types";
import { distanceKm } from "../../map/geo";
import { LIBRARY_SAME_NAME_M } from "../../workspace/preferences";
import { shortTrips } from "./shortTrips";
import { ConsoleLine } from "../../shell/messageConsole";

const NO_STREET_LINES: readonly StreetLineInput[] = [];

interface Props {
  map: MapLibreMap | null;
  /** Where the side panel renders; inline when `null`. */
  panel?: HTMLElement | null;
  /** The lines drawn in the street line tool (those with two points or more). */
  streetLines?: readonly StreetLineInput[];
  /** Rail service lines published in the railway tool, if any. */
  railLines?: Timetable | null;
  /** Cable car and ferry lines from the plugin tools (ADR-0037). */
  pluginLines?: readonly PluginLineInput[];
  /** On-demand bus zones from the service zone kit. */
  demandZones?: readonly DemandZone[];
  /** Stops with the same name within this many metres are one station (Project preferences). */
  sameNameM?: number;
  /** The project's walking and change values (Project preferences → All parameters). */
  projectSettings?: Partial<Settings>;
  /** Existing networks imported from GTFS feeds (GTFS plugin). */
  gtfsFeeds?: readonly GtfsFeed[];
  /** Saves the imported feeds; absent when the planner may only look. */
  onGtfsFeeds?: (doc: GtfsNetworkDoc) => void;
  /** The project's name, for the GTFS download. */
  projectName?: string;
  /** Turns an imported GTFS route into a line of the project's own; absent when the planner may only look. */
  onEditGtfsRoute?: (feedId: string, routeId: string) => void;
  /** Planner loader; tests inject a fake. */
  loadPlanner?: PlannerLoader;
  /** GTFS engine loader; tests inject one. */
  loadGtfs?: GtfsEngineLoader;
  /** Ground heights at points, so walks are timed on their slope; tests inject a fake. */
  fetchHeights?: HeightFetcher;
  /** The railway as drawn: rides on its lines are drawn along its tracks. */
  railway?: Network | null;
  /** Rail engine loader (the tracks' centre lines); tests inject one. */
  loadRail?: RailEngineLoader;
  /** Walk network loader, so walks follow the streets; `null` keeps the straight-line estimate. Tests inject one. */
  loadWalk?: WalkEngineLoader | null;
  /** Fetches the walkable ways of one street tile; tests inject one. */
  fetchWalkTiles?: WalkTileFetcher;
  /** The project's own lines on every day type, for the GTFS download (weekday only when absent). */
  allDayFeed?: AllDayFeed;
  /** The drawn stations (Schematic tab network): their step-free access, bike parking and tariff zones. */
  stationNet?: SchematicNetwork | null;
  /** The Schematic tab's settings: park and ride stations and tariff zones. */
  schematic?: SchematicDoc | null;
  /** The project's fare structure and fares (Tables tab). */
  fares?: FaresDoc | null;
  /** The project's currency and its value of one international dollar, once the cost tables ran. */
  farePrices?: { currency: string | null; perIntl: number } | null;
  /** Driving to a park and ride station and cycling to a station (Project preferences, else the library). */
  parkValues?: Record<ParkMode, ParkValues>;
}

const LIBRARY_PARK = parkValuesFrom(undefined);

const PROFILE_START = 4 * 3600;
const PROFILE_END = 25 * 3600;
const NO_PLUGIN_LINES: readonly PluginLineInput[] = [];
const NO_FEEDS: readonly GtfsFeed[] = [];
const NO_ZONES: readonly DemandZone[] = [];

/** Purpose: whether a point lies inside a ring (even-odd rule). */
function inRing(p: LonLat, ring: readonly LonLat[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Purpose: a headway as "45 s" or "15 min". */
const formatHeadway = (s: number) =>
  s < 120 ? tNow("jp.s", { n: Math.round(s) }) : tNow("jp.min", { n: Math.round(s / 60) });

/** What the planner answered for A, B and the time: journeys, or why there are none. */
interface Planned {
  plan: Plan | null;
  error: string | null;
}
const NOT_PLANNED: Planned = { plan: null, error: null };
const NO_PROFILE: ProfilePoint[] = [];
const NO_STOPS: Timetable["stops"] = [];
const EMPTY_TT: Timetable = { stops: [], routes: [], trips: [], transfers: [], frequency_patterns: [] };

/** One line of the itinerary: a walk, a ride, or a change (walk and wait between two rides). */
type Step =
  | { kind: "walk"; at: number; text: string }
  | { kind: "park"; at: number; text: string }
  | { kind: "ride"; at: number; leg: Extract<Leg, { type: "ride" }> }
  | { kind: "change"; at: number; text: string };

/** Purpose: legs as design A's itinerary; the first wait is left out (it is in the tiles and the tip). */
function steps(j: Journey): Step[] {
  const out: Step[] = [];
  const legs = j.legs;
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i]!;
    if (l.type === "ride") {
      out.push({ kind: "ride", at: l.start_s, leg: l });
    } else if (l.type === "park_ride") {
      out.push({
        kind: "park",
        at: l.start_s,
        text: tNow(l.mode === "car" ? "jp.driveTo" : "jp.cycleTo", {
          km: (l.distance_m / 1000).toFixed(1),
          to: l.to.name,
          time: duration(l.end_s - l.start_s - l.park_s),
          park: duration(l.park_s),
        }),
      });
    } else if (l.type === "walk" && l.kind !== "transfer") {
      const to = l.kind === "access" ? l.to.name : "B";
      const what =
        l.kind === "direct" ? tNow("jp.walkAll") : tNow("jp.walkTo", { m: Math.round(l.distance_m), to });
      out.push({
        kind: "walk",
        at: l.start_s,
        text: tNow("jp.stepTime", { what, time: duration(l.end_s - l.start_s) }),
      });
    } else if (l.type === "walk" || (l.type === "wait" && l.kind === "transfer")) {
      // A change: an optional transfer walk followed by an optional wait.
      const walk = l.type === "walk" ? l : null;
      const next = legs[i + 1];
      const wait = l.type === "wait" ? l : next?.type === "wait" && next.kind === "transfer" ? next : null;
      if (walk && wait) i++;
      const where = walk
        ? walk.to.platform_code
          ? tNow("jp.platform", { code: walk.to.platform_code })
          : walk.to.name
        : (wait!.at.platform_code ?? wait!.at.name);
      const parts = [
        walk && tNow("jp.walkPart", { time: duration(walk.end_s - walk.start_s) }),
        wait && tNow("jp.waitPart", { time: duration(wait.end_s - wait.start_s) }),
      ].filter(Boolean);
      out.push({
        kind: "change",
        at: l.start_s,
        text: tNow("jp.changeTo", { where, parts: parts.join(tNow("setup.x.sep")) }),
      });
    }
  }
  return out;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Purpose: the A or B marker element (A filled, B outlined, as in design A). */
function pinElement(label: string): HTMLElement {
  const el = document.createElement("div");
  el.textContent = label;
  el.setAttribute("aria-label", tNow("jp.point", { label }));
  Object.assign(el.style, {
    width: "30px",
    height: "30px",
    boxSizing: "border-box",
    borderRadius: "50%",
    background: label === "A" ? "#0f172a" : "#ffffff",
    color: label === "A" ? "#ffffff" : "#0f172a",
    border: "2px solid #0f172a",
    font: "700 14px/26px system-ui, sans-serif",
    textAlign: "center",
    boxShadow: "0 1px 4px rgba(0,0,0,.35)",
    cursor: "grab",
  });
  return el;
}

/** Purpose: "Near <stop>" for a point, from the closest stop within 1 km. */
function nearName(tt: Timetable | null, p: LonLat): string | null {
  if (!tt) return null;
  const k = Math.cos((p[1] * Math.PI) / 180);
  let best: { d: number; name: string } | null = null;
  for (const s of tt.stops) {
    const d = Math.hypot((s.stop_lon - p[0]) * k, s.stop_lat - p[1]) * 111_320;
    if (d <= 1000 && (!best || d < best.d)) best = { d, name: s.stop_name };
  }
  return best ? tNow("jp.near", { name: best.name }) : null;
}

/**
 * Purpose: the journey time benchmark (ADR-0034), laid out as design A. The planner picks A and B on the
 * map and a departure or arrival time; the panel shows the total, its split into walking, waiting, on board
 * and change time, the itinerary, journeys with fewer changes, and the journey time through the day.
 * Side effects: adds layers, two markers and a click handler to the map while mounted.
 */
export function JourneyPlanner({
  map,
  panel = null,
  streetLines = NO_STREET_LINES,
  railLines = null,
  pluginLines = NO_PLUGIN_LINES,
  demandZones = NO_ZONES,
  sameNameM = LIBRARY_SAME_NAME_M,
  projectSettings,
  onEditGtfsRoute,
  gtfsFeeds = NO_FEEDS,
  onGtfsFeeds,
  projectName = "",
  loadPlanner = loadWasmPlanner,
  loadGtfs,
  allDayFeed,
  fetchHeights = fetchGroundHeights,
  railway = null,
  loadRail = loadRailEngine,
  loadWalk = loadWalkEngine,
  fetchWalkTiles = fetchWalkTile,
  stationNet = null,
  schematic = null,
  fares = null,
  farePrices = null,
  parkValues = LIBRARY_PARK,
}: Props) {
  const { t, tn } = useI18n();
  const engineText = useEngineText();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [useRailLines, setUseRailLines] = useState(true);
  const [settings, setSettings] = useState<Partial<Settings>>({});
  const [engine, setEngine] = useState<PlannerEngine | null>(null);
  const [summary, setSummary] = useState<NetworkSummary | null>(null);
  const [a, setA] = useState<LonLat | null>(null);
  const [b, setB] = useState<LonLat | null>(null);
  const [picking, setPicking] = useState<"a" | "b" | null>(null);
  const [mode, setMode] = useState<TimeMode>("depart_at");
  const [timeText, setTimeText] = useState("08:00");
  const [stepMin, setStepMin] = useState(10);
  const [chosen, setChosen] = useState(0);
  const [showTable, setShowTable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stepFree, setStepFree] = useState(false);
  const [access, setAccess] = useState<"walk" | ParkMode>("walk");

  // Each street line with its own ids, so two lines of the same name cannot collide.
  const street = useMemo(() => {
    const parts = streetLines.flatMap((l, i) => {
      const tt = skipped.has(`street:${i}`) ? null : streetLineTimetable(l);
      return tt ? [prefixTimetable(tt, `s${i}:`)] : [];
    });
    return parts.length ? mergeTimetables(parts) : null;
  }, [streetLines, skipped]);
  const drawnRail = useMemo(
    () =>
      railLines && useRailLines && (railLines.trips.length || railLines.frequency_patterns?.length)
        ? prefixTimetable(railLines, "lines:")
        : null,
    [railLines, useRailLines],
  );
  const timetable: Timetable | null = useMemo(() => {
    const plugin = pluginLines.filter((l) => !skipped.has(l.id)).map((l) => pluginLineTimetable(l));
    const existing = gtfsFeeds
      .filter((f) => !skipped.has(`gtfs:${f.id}`))
      .map((f) => prefixTimetable(feedTimetable(f), `gtfs:${f.id}:`));
    const parts = [street, drawnRail, ...plugin, ...existing].filter((p): p is Timetable => p !== null);
    return parts.length ? mergeTimetables(parts) : null;
  }, [street, drawnRail, pluginLines, gtfsFeeds, skipped]);
  // Trips that end short of their line's usual end, with where they end (B084).
  const short = useMemo(() => shortTrips(timetable), [timetable]);
  // The project's own lines, all of them, for the GTFS download.
  const ownLines: Timetable | null = useMemo(() => {
    const parts = [
      ...streetLines.map((l, i) => {
        const tt = streetLineTimetable(l);
        return tt ? prefixTimetable(tt, `s${i}:`) : null;
      }),
      railLines && (railLines.trips.length || railLines.frequency_patterns?.length)
        ? prefixTimetable(railLines, "lines:")
        : null,
      ...pluginLines.map((l) => pluginLineTimetable(l)),
    ].filter((p): p is Timetable => p !== null);
    return parts.length ? mergeTimetables(parts) : null;
  }, [streetLines, railLines, pluginLines]);
  // Ground heights of the stops and of A and B: walks are timed on the slope between their ends.
  const [stopHeights, setStopHeights] = useState<ReadonlyMap<string, number | null>>(new Map());
  const stopHeightsRef = useRef(stopHeights);
  stopHeightsRef.current = stopHeights;
  const [heightsFailed, setHeightsFailed] = useState(false);
  useEffect(() => {
    if (!timetable) return;
    const want = missingStopPoints(timetable, stopHeightsRef.current);
    if (!want.length) return;
    let alive = true;
    fetchHeightsByKey(want, fetchHeights)
      .then((got) => {
        if (!alive) return;
        setHeightsFailed(false);
        setStopHeights((prev) => new Map([...prev, ...got]));
      })
      .catch(() => alive && setHeightsFailed(true));
    return () => {
      alive = false;
    };
  }, [timetable, fetchHeights]);
  // What the drawings record about the stops: step-free access, bike parking, park and ride, tariff zones.
  const fareStructure = fares?.structure ?? "flat";
  const drawn = useMemo(
    () => (stationNet ? drawnStops(stationNet, schematic, fareStructure === "zonal") : []),
    [stationNet, schematic, fareStructure],
  );
  const annotated = useMemo(
    () => (timetable ? withStopFacts(withStopHeights(timetable, stopHeights), drawn) : null),
    [timetable, stopHeights, drawn],
  );
  const routed = annotated?.timetable ?? null;
  const facts = annotated?.facts;
  const aZ = usePointHeight(a, fetchHeights);
  const bZ = usePointHeight(b, fetchHeights);
  const toggle = (id: string, use: boolean) =>
    setSkipped((s) => {
      const n = new Set(s);
      if (use) n.delete(id);
      else n.add(id);
      return n;
    });

  // Compile the timetable whenever it, its stop heights or the settings change.
  useEffect(() => {
    if (!routed) {
      setEngine(null);
      setSummary(null);
      return;
    }
    let alive = true;
    let made: PlannerEngine | null = null;
    loadPlanner(routed, {
      same_name_station_m: sameNameM,
      ...projectSettings,
      ...settings,
      ...(stepFree ? { step_free: true } : {}),
    })
      .then(async (e) => {
        made = e;
        if (!alive) return e.dispose();
        const s = await e.summary();
        if (!alive) return;
        setEngine(e);
        setSummary(s);
        setError(null);
      })
      .catch((err) => setError(tNow("jp.engineFailed", { error: engineErrorText(err) })));
    return () => {
      alive = false;
      if (!made) return;
      const gone = made;
      // No question goes to an engine that is ended: until the new one is compiled there is no answer, not
      // "the journey planner stopped" (Damascus retest, 14 Dec: three such errors while stop heights came in).
      setEngine((e) => (e === gone ? null : e));
      gone.dispose();
    };
  }, [routed, settings, sameNameM, projectSettings, stepFree, loadPlanner]);

  // The walks from A and to B along the streets; until they are loaded the planner's own estimate applies.
  // The walks at a change in the planned journeys follow once the plan names them.
  const [changes, setChanges] = useState<[string, string][]>([]);
  const effective = { ...projectSettings, ...settings };
  const streetWalks = useStreetWalks({
    a,
    b,
    stops: routed?.stops ?? NO_STOPS,
    maxAccessM: effective.max_access_m ?? 1000,
    maxWalkOnlyM: effective.max_walk_only_m ?? 3000,
    walkSpeedKmh: effective.walk_speed_kmh ?? 4.5,
    walkSlopeK: effective.walk_slope_k ?? 3.5,
    stepFree,
    loadWalk: engine?.planWithWalks ? loadWalk : null,
    fetchTile: fetchWalkTiles,
    fetchHeights,
    changes,
  });
  // The drives or rides from A to the stations the car or bicycle may be parked at.
  const parkStops = useMemo(
    () =>
      access === "walk" || !routed || !facts
        ? NO_STOPS
        : routed.stops.filter((s) =>
            access === "car" ? facts.get(s.stop_id)?.parkRide : facts.get(s.stop_id)?.bike,
          ),
    [access, routed, facts],
  );
  const parkFor = access === "walk" ? null : parkValues[access];
  const park = useParkRoutes({
    a,
    mode: access === "walk" ? null : access,
    stops: parkStops,
    values: parkFor ?? parkValues.car,
    loadWalk: engine?.planWithWalks ? loadWalk : null,
    fetchTile: fetchWalkTiles,
  });
  const parkRoutes = park.routes;
  const baseWalks = streetWalks.walks?.walks ?? null;
  const walks = useMemo(
    () =>
      parkRoutes?.park.length
        ? { ...(baseWalks ?? { access: [], egress: [] }), park: parkRoutes.park }
        : baseWalks,
    [baseWalks, parkRoutes],
  );
  const time = parseClock(timeText);
  const planned = useAnswer(
    (): Planned | Promise<Planned> => {
      if (!engine || !a || !b || time === null) return NOT_PLANNED;
      const failed = (err: unknown): Planned => ({ plan: null, error: engineErrorText(err) });
      try {
        const q = { from: a, to: b, time_s: time, mode, ...pointHeights(aZ, bZ) };
        const plan = walks && engine.planWithWalks ? engine.planWithWalks(q, walks) : engine.plan(q);
        return plan instanceof Promise
          ? plan.then((p) => ({ plan: p, error: null }), failed)
          : { plan, error: null };
      } catch (err) {
        return failed(err);
      }
    },
    NOT_PLANNED,
    [engine, a, b, time, mode, aZ, bZ, walks],
  );
  const plan = planned.plan;
  useEffect(() => setChanges(changeWalks(plan?.journeys ?? [])), [plan]);
  useEffect(() => setChosen(0), [plan]);
  const profile = useAnswer(
    (): ProfilePoint[] | Promise<ProfilePoint[]> => {
      if (!engine || !a || !b) return NO_PROFILE;
      try {
        const q = {
          from: a,
          to: b,
          mode,
          start_s: PROFILE_START,
          end_s: PROFILE_END,
          step_s: stepMin * 60,
          ...pointHeights(aZ, bZ),
        };
        const points =
          walks && engine.profileWithWalks ? engine.profileWithWalks(q, walks) : engine.profile(q);
        return points instanceof Promise ? points.catch(() => NO_PROFILE) : points;
      } catch {
        return NO_PROFILE;
      }
    },
    NO_PROFILE,
    [engine, a, b, mode, stepMin, aZ, bZ, walks],
  );
  const journey = plan?.journeys[chosen] ?? null;

  // Map layers, network and journey drawing.
  useEffect(() => {
    if (!map) return;
    ensureLayers(map);
    return () => removeLayers(map);
  }, [map]);
  useEffect(() => {
    if (map) drawNetwork(map, timetable ?? EMPTY_TT);
  }, [map, timetable]);
  // Rides are drawn along their street line or the railway's tracks, walks along the streets.
  const [tracks, setTracks] = useState<LonLat[][]>([]);
  const railKey = drawnRail && railway?.tracks?.length ? JSON.stringify(railway) : "";
  useEffect(() => {
    if (!railKey) {
      setTracks([]);
      return;
    }
    let live = true;
    void loadRail()
      .then((e) => {
        try {
          const view = e.build(JSON.parse(railKey) as Network, null);
          if (live) setTracks(railLinkLines(trackLayerLines(view), view.stations));
        } finally {
          e.dispose();
        }
      })
      .catch(() => live && setTracks([]));
    return () => {
      live = false;
    };
  }, [railKey, loadRail]);
  const rideSources: RideSources = useMemo(() => {
    const lines = new Map<string, LineView>();
    streetLines.forEach((l, i) => lines.set(`s${i}:street-${l.name}`, l.view));
    return lines.size || tracks.length ? { street: lines, tracks } : NO_RIDE_SOURCES;
  }, [streetLines, tracks]);
  const walkPaths = streetWalks.walks?.paths;
  const parkPaths = parkRoutes?.paths;
  useEffect(() => {
    if (map)
      drawJourney(map, journey, {
        walk: (l) => walkLegPath(l, walkPaths),
        ride: (l) => ridePath(l, rideSources),
        park: (l) => (l.to.stop_id ? parkPaths?.get(l.to.stop_id) : null),
      });
  }, [map, journey, walkPaths, parkPaths, rideSources]);
  // One ticket for the whole journey under the project's fare structure, changes free.
  const fare = useMemo(
    () =>
      journey && routed
        ? journeyFare(journey, routed, facts ?? new Map(), fareStructure, fares?.values)
        : null,
    [journey, routed, facts, fareStructure, fares?.values],
  );
  const shownZones = useMemo(
    () => demandZones.filter((z) => !skipped.has(`zone:${z.id}`)),
    [demandZones, skipped],
  );
  useEffect(() => {
    if (map) drawZones(map, shownZones);
  }, [map, shownZones]);
  // An on-demand ride when A and B are both in a zone: the zone's average wait plus the ride for this trip.
  const onDemand = useMemo(() => {
    if (!a || !b) return null;
    const z = shownZones.find(
      (x) => inRing(a, x.ring) && inRing(b, x.ring) && (x.simulated || x.view.wait_s !== null),
    );
    if (!z) return null;
    const ride = z.view.ride_fixed_s + distanceKm(a, b) * z.view.ride_s_per_km;
    // The simulated day's average wait, when the planner ran it; else the estimate's.
    return { name: z.name, wait: z.simulated?.wait_s ?? z.view.wait_s!, ride };
  }, [a, b, shownZones]);

  // Picking A and B by clicking the map. Once both are chosen they stay until the planner clears them.
  const done = !!a && !!b;
  const pickRef = useRef(picking);
  pickRef.current = done ? null : picking;
  useEffect(() => {
    if (!map) return;
    const onClick = (e: MapMouseEvent) => {
      const which = pickRef.current;
      if (!which) return;
      const p: LonLat = [e.lngLat.lng, e.lngLat.lat];
      if (which === "a") {
        setA(p);
        setPicking((cur) => (cur === "a" && !b ? "b" : null));
      } else {
        setB(p);
        setPicking(null);
      }
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map, b]);
  useEffect(() => {
    if (!map) return;
    const canvas = map.getCanvas?.();
    if (canvas) canvas.style.cursor = picking && !done ? "crosshair" : "";
  }, [map, picking, done]);

  // Draggable A and B markers.
  const markers = useRef<{ a?: Marker; b?: Marker }>({});
  useEffect(() => {
    if (!map) return;
    for (const [key, pos, set] of [
      ["a", a, setA],
      ["b", b, setB],
    ] as const) {
      const m = markers.current[key];
      if (!pos) {
        m?.remove();
        delete markers.current[key];
        continue;
      }
      if (m) {
        m.setLngLat(pos);
        m.setDraggable(!(a && b));
        continue;
      }
      const nm = new Marker({ element: pinElement(key.toUpperCase()), draggable: !(a && b) })
        .setLngLat(pos)
        .addTo(map);
      nm.on("dragend", () => {
        const ll = nm.getLngLat();
        set([ll.lng, ll.lat]);
      });
      markers.current[key] = nm;
    }
  }, [map, a, b]);
  useEffect(
    () => () => {
      markers.current.a?.remove();
      markers.current.b?.remove();
      markers.current = {};
    },
    [],
  );

  const gtfsSkipped = useMemo(
    () => new Set([...skipped].filter((k) => k.startsWith("gtfs:")).map((k) => k.slice(5))),
    [skipped],
  );

  const totals = profile.flatMap((p) => (p.journey ? [p.journey.total_s] : []));
  const arriveBy = mode === "arrive_by";
  const parts = journey
    ? PARTS.filter(
        (p) =>
          (p.key !== "early_arrival_s" || arriveBy) &&
          (p.key !== "park_ride_s" || part(journey.breakdown, p.key) > 0),
      )
    : [];

  const networkControls = (
    <div className="space-y-2">
      {streetLines.map((l, i) => {
        const key = `street:${i}`;
        const { peakS, offPeakS } = streetHeadways(l);
        return (
          <label key={key} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!skipped.has(key)}
              onChange={(e) =>
                setSkipped((s) => {
                  const n = new Set(s);
                  if (e.target.checked) n.delete(key);
                  else n.add(key);
                  return n;
                })
              }
            />
            {t("jp.streetLine", {
              name: l.name,
              headway: Math.round(offPeakS / 6) / 10,
              peak: Math.round(peakS / 6) / 10,
            })}
          </label>
        );
      })}
      {railLines && (railLines.trips.length > 0 || railLines.frequency_patterns?.length > 0) && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={useRailLines} onChange={(e) => setUseRailLines(e.target.checked)} />
          {t("jp.railLines", {
            names: railLines.routes.map((r) => r.route_short_name).join(t("setup.x.sep")),
            trips: railLines.trips.length,
          })}
        </label>
      )}
      {pluginLines.map((l) => (
        <label key={l.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!skipped.has(l.id)}
            onChange={(e) => toggle(l.id, e.target.checked)}
          />
          {t(l.mode === "ferry" ? "jp.ferry" : "jp.cableCar", {
            name: l.name,
            headway: formatHeadway(l.headwayS),
          })}
        </label>
      ))}
      {demandZones.map((z) => (
        <label key={z.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!skipped.has(`zone:${z.id}`)}
            onChange={(e) => toggle(`zone:${z.id}`, e.target.checked)}
          />
          {z.simulated
            ? t("jp.drtZoneSim", {
                name: z.name,
                wait: duration(z.simulated.wait_s),
                ride: duration(z.simulated.ride_s),
              })
            : z.view.wait_s === null
              ? t("jp.drtZoneShort", { name: z.name })
              : t("jp.drtZone", {
                  name: z.name,
                  wait: duration(z.view.wait_s),
                  ride: duration(z.view.ride_s),
                })}
        </label>
      ))}
      {!timetable && <p className="text-xs text-slate-600">{t("jp.noTimetable")}</p>}
      <GtfsSection
        map={map}
        feeds={gtfsFeeds}
        skipped={gtfsSkipped}
        onToggle={(id, use) => toggle(`gtfs:${id}`, use)}
        onChange={onGtfsFeeds}
        ownLines={ownLines}
        {...(allDayFeed ? { allDays: allDayFeed } : {})}
        projectName={projectName}
        {...(onEditGtfsRoute ? { onEditRoute: onEditGtfsRoute } : {})}
        {...(loadGtfs ? { loadEngine: loadGtfs } : {})}
      />
      {summary && (
        <p className="text-xs text-slate-600" data-testid="network-summary">
          {t("jp.summary", { stops: summary.stops, routes: summary.routes, trips: summary.trips })}
          {summary.first_departure_s !== null &&
            t("jp.service", {
              from: clock(summary.first_departure_s),
              to: clock(summary.last_arrival_s ?? 0),
            })}
          {summary.joined_by_name ? tn("jp.joined", summary.joined_by_name) : ""}
        </p>
      )}
      {summary?.warnings.slice(0, 3).map((w, k) => (
        <p key={w} className="text-xs text-amber-700">
          {engineText({ text: w, msg: summary.warning_msgs?.[k] })}
        </p>
      ))}
    </div>
  );

  const body = (
    <div className="flex min-h-full flex-col text-sm text-slate-900">
      {/* Question: A, B, time. */}
      <div className="flex flex-col gap-3 border-b border-slate-200 px-5 pb-4 pt-5">
        <h2 className="text-lg font-semibold">{t("jp.title")}</h2>
        <div className="flex flex-col overflow-hidden rounded-lg border border-slate-300">
          {(["a", "b"] as const).map((k) => {
            const pos = k === "a" ? a : b;
            const label =
              picking === k
                ? t("jp.clickMap")
                : pos
                  ? (nearName(timetable, pos) ?? `${pos[1].toFixed(4)}, ${pos[0].toFixed(4)}`)
                  : t("jp.pickMap");
            return (
              <button
                key={k}
                type="button"
                aria-pressed={picking === k}
                aria-label={t("jp.pointButton", { point: k.toUpperCase(), label })}
                disabled={done}
                // Pressing a point that is already waiting for its click keeps it waiting (a second press used to
                // switch picking off, so the next map click was ignored).
                onClick={() => setPicking(k)}
                className={`flex h-11 items-center gap-2.5 px-3 text-start ${k === "a" ? "border-b border-slate-200" : ""} ${picking === k ? "bg-blue-50" : "bg-white hover:bg-slate-50"}`}
              >
                <span
                  className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-xs font-bold ${k === "a" ? "bg-slate-900 text-white" : "border-2 border-slate-900"}`}
                >
                  {k.toUpperCase()}
                </span>
                <span className={pos || picking === k ? "" : "text-slate-500"}>{label}</span>
              </button>
            );
          })}
        </div>
        {(a || b) && (
          <button
            type="button"
            className="self-start text-xs text-blue-700 underline"
            onClick={() => {
              setA(null);
              setB(null);
              setPicking("a");
            }}
          >
            {t("jp.clear")}
          </button>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label={t("jp.time")} className="flex rounded-lg bg-slate-100 p-[3px]">
            {(
              [
                ["depart_at", t("jp.departAt")],
                ["arrive_by", t("jp.arriveBy")],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`h-8 rounded-md px-3 text-[13px] ${mode === m ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 px-2.5">
            <span className="text-slate-600">{t("jp.time")}</span>
            <input
              type="time"
              aria-label={t("jp.timeOfDay")}
              value={timeText}
              onChange={(e) => setTimeText(e.target.value)}
              className="w-28 border-0 font-semibold outline-none"
            />
          </label>
          <span className="text-xs text-slate-600">{t("jp.weekday")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={stepFree} onChange={(e) => setStepFree(e.target.checked)} />
            {t("jp.stepFree")}
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-slate-600">{t("jp.access")}</span>
            <select
              value={access}
              onChange={(e) => setAccess(e.target.value as "walk" | ParkMode)}
              className="rounded border border-slate-300 px-1 py-0.5"
            >
              <option value="walk">{t("jp.access.walk")}</option>
              <option value="bike">{t("jp.access.bike")}</option>
              <option value="car">{t("jp.access.car")}</option>
            </select>
          </label>
        </div>
        {stepFree && <p className="text-xs text-slate-600">{t("jp.stepFreeNote")}</p>}
        <ConsoleBusy
          label={t("jp.title")}
          step={access !== "walk" && a && park.state === "loading" ? t("jp.park.loading") : null}
        />
        {access !== "walk" && a && park.state !== "loading" && (
          <p className="text-xs text-slate-600" role="status" data-testid="park-status">
            {park.state === "failed"
              ? t("jp.park.failed")
              : park.state === "ready" && !parkRoutes?.park.length
                ? t(access === "car" ? "jp.park.noneCar" : "jp.park.noneBike", {
                    km: Math.round((parkFor?.maxM ?? 0) / 100) / 10,
                  })
                : null}
          </p>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3.5 px-5 py-4">
        <ConsoleLine
          kind="error"
          source={t("tab.simulator")}
          text={(error ?? planned.error) ? (error ?? planned.error) : null}
        />
        {onDemand && (
          <p className="rounded-lg bg-purple-50 px-3 py-2 text-purple-950" data-testid="on-demand">
            {t("jp.drtTrip", {
              name: onDemand.name,
              total: duration(onDemand.wait + onDemand.ride),
              wait: duration(onDemand.wait),
              ride: duration(onDemand.ride),
            })}
          </p>
        )}

        {!timetable && networkControls}

        {timetable && (!a || !b) && <p className="text-slate-600">{t("jp.pickAB")}</p>}

        {plan?.walk_only && journey && (
          <p role="status" className="text-slate-600">
            {t("jp.walkOnly", { m: settings.max_access_m ?? 1000 })}
          </p>
        )}

        {plan && !journey && (
          <p role="status" className="text-slate-600">
            {t(arriveBy ? "jp.noJourneyBefore" : "jp.noJourneyAfter", { m: settings.max_access_m ?? 1000 })}
          </p>
        )}

        {journey && (
          <section aria-label={t("jp.result")} className="flex flex-col gap-3.5">
            <div className="flex items-baseline gap-2.5">
              <span className="text-4xl font-bold tracking-tight tabular-nums" data-testid="total">
                {duration(journey.total_s)}
              </span>
              <span className="text-[13px] text-slate-600">
                {clock(journey.depart_s)} → {clock(journey.arrive_s)} · {tn("jp.changes", journey.transfers)}
              </span>
            </div>
            <div
              className="flex h-3.5 gap-0.5 overflow-hidden rounded"
              role="img"
              aria-label={t("jp.timeSplit")}
            >
              {parts
                .filter((p) => part(journey.breakdown, p.key) > 0)
                .map((p) => (
                  <div
                    key={p.key}
                    title={t("jp.partTitle", {
                      label: t(p.label),
                      time: duration(part(journey.breakdown, p.key)),
                    })}
                    style={{
                      width: `${(part(journey.breakdown, p.key) / journey.total_s) * 100}%`,
                      background: p.color,
                    }}
                  />
                ))}
            </div>
            <dl
              className="grid gap-1.5 text-[11px] text-slate-600"
              style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}
            >
              {parts.map((p) => (
                <div key={p.key} className="flex flex-col-reverse gap-0.5">
                  <dt>{t(p.short)}</dt>
                  <dd className="flex items-center gap-1 text-[15px] font-semibold tabular-nums text-slate-900">
                    <span
                      className="inline-block h-2 w-2 rounded-sm"
                      style={{ background: p.color }}
                      aria-hidden="true"
                    />
                    {minutes(part(journey.breakdown, p.key))}
                  </dd>
                </div>
              ))}
            </dl>
            {journey.rides > 0 && journey.leave_s > journey.depart_s && (
              <p className="rounded-lg bg-blue-50 px-3 py-2.5 text-[13px] text-blue-900">
                {t("jp.leaveAt", { time: clock(journey.leave_s), total: duration(journey.door_to_door_s) })}
              </p>
            )}
            {fare && (
              <p className="text-[13px]" data-testid="fare">
                {t(`jp.fare.${fare.structure}`, {
                  fare: farePrices
                    ? fmtFare(fare.intl * farePrices.perIntl, farePrices.currency)
                    : t("jp.fareIntl", { v: fare.intl.toFixed(2) }),
                  zones: fare.zones,
                  km: fare.km.toFixed(1),
                })}
                {!farePrices && <span className="block text-xs text-slate-600">{t("jp.fareIntlNote")}</span>}
              </p>
            )}
            {plan!.journeys.length > 1 && (
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("jp.alternatives")}>
                {plan!.journeys.map((j, i) => (
                  <button
                    key={i}
                    type="button"
                    role="tab"
                    aria-selected={i === chosen}
                    onClick={() => setChosen(i)}
                    className={`h-7 rounded-md border px-2 text-xs ${i === chosen ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 hover:bg-slate-50"}`}
                  >
                    {duration(j.total_s)} · {j.rides === 0 ? t("jp.walk") : tn("jp.changes", j.transfers)}
                  </button>
                ))}
              </div>
            )}
            <ol aria-label={t("jp.itinerary")} className="flex flex-col text-[13px]">
              {steps(journey).map((s, i) => (
                <li key={i} className="flex gap-3 py-1.5">
                  <span className="w-11 shrink-0 tabular-nums text-slate-600">{clock(s.at)}</span>
                  {s.kind === "ride" ? (
                    <span>
                      <span
                        className="me-1 rounded px-1.5 py-px text-xs font-bold text-white"
                        style={{ background: `#${s.leg.route_color ?? "1f2937"}` }}
                      >
                        {s.leg.route_short_name}
                      </span>
                      {s.leg.from.name} → <b className="font-semibold">{s.leg.to.name}</b> ·{" "}
                      {duration(s.leg.end_s - s.leg.start_s)}
                      {s.leg.intermediate_stops > 0 &&
                        t("setup.x.sep") + tn("jp.stops", s.leg.intermediate_stops)}
                      {s.leg.guaranteed && <span className="ms-1 text-emerald-700">{t("jp.timed")}</span>}
                      {short.has(s.leg.trip_id) && (
                        <span className="ms-1 text-amber-800">
                          {t("jp.shortTrip", { end: short.get(s.leg.trip_id)! })}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span>{s.text}</span>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}

        {profile.length > 0 && (
          <section
            aria-label={t("jp.throughDay")}
            className="flex flex-col gap-2 border-t border-slate-200 pt-3"
          >
            <div className="flex items-baseline gap-2">
              <h3 className="text-[13px] font-semibold">{t("jp.throughDay")}</h3>
              {totals.length > 0 && (
                <span className="text-xs text-slate-600">
                  {t("jp.stats", {
                    fast: minutes(Math.min(...totals)),
                    median: minutes(median(totals)),
                    slow: minutes(Math.max(...totals)),
                  })}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">{t("jp.chartNote")}</p>
            <ProfileChart
              points={profile}
              selected={time}
              peaks={projectServiceDay().peaks}
              onSelect={(t) => setTimeText(clock(t))}
            />
            <div className="flex items-center gap-3 text-xs text-slate-600">
              <button type="button" className="underline" onClick={() => setShowTable(!showTable)}>
                {t(showTable ? "jp.hideTable" : "jp.showTable")}
              </button>
              <label className="ms-auto">
                {t("jp.every")}{" "}
                <select
                  aria-label={t("jp.profileStep")}
                  value={stepMin}
                  onChange={(e) => setStepMin(Number(e.target.value))}
                  className="rounded border border-slate-300"
                >
                  {[5, 10, 15, 30, 60].map((s) => (
                    <option key={s} value={s}>
                      {t("jp.min", { n: s })}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {showTable && (
              <table className="w-full text-xs tabular-nums">
                <thead>
                  <tr className="text-start text-slate-600">
                    <th>{t("jp.time")}</th>
                    <th>{t("jp.th.total")}</th>
                    <th>{t("jp.part.walkShort")}</th>
                    <th>{t("jp.part.waitShort")}</th>
                    <th>{t("jp.part.onBoard")}</th>
                    <th>{t("jp.th.change")}</th>
                    <th>{t("jp.th.changes")}</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.map((p) => (
                    <tr key={p.time_s}>
                      <td>{clock(p.time_s)}</td>
                      {p.journey ? (
                        <>
                          <td>{duration(p.journey.total_s)}</td>
                          <td>{duration(p.journey.breakdown.walk_s)}</td>
                          <td>
                            {duration(p.journey.breakdown.wait_s + p.journey.breakdown.early_arrival_s)}
                          </td>
                          <td>{duration(p.journey.breakdown.in_vehicle_s)}</td>
                          <td>
                            {duration(
                              p.journey.breakdown.transfer_walk_s + p.journey.breakdown.transfer_wait_s,
                            )}
                          </td>
                          <td>{p.journey.transfers}</td>
                        </>
                      ) : (
                        <td colSpan={6}>{t("jp.noJourney")}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        <div className="mt-auto flex flex-col gap-2 border-t border-slate-200 pt-3 text-xs">
          {timetable && (
            <details>
              <summary className="cursor-pointer text-slate-600">{t("jp.network")}</summary>
              <div className="mt-2">{networkControls}</div>
            </details>
          )}
          <details>
            <summary className="cursor-pointer text-slate-600">{t("jp.walking")}</summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(
                [
                  ["walk_speed_kmh", "jp.set.walkSpeed", 4.5, 0.1],
                  ["max_access_m", "jp.set.maxAccess", 1000, 50],
                  ["max_transfer_m", "jp.set.maxTransfer", 400, 50],
                  ["same_name_station_m", "jp.set.sameName", sameNameM, 50],
                  ["min_change_s", "jp.set.minChange", 60, 10],
                  ["max_rides", "jp.set.maxRides", 5, 1],
                ] as const
              ).map(([key, label, def, stepv]) => (
                <label key={key} className="flex flex-col gap-0.5">
                  <span className="text-slate-600">{t(label)}</span>
                  <input
                    type="number"
                    step={stepv}
                    min={0}
                    value={settings[key] ?? projectSettings?.[key] ?? def}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setSettings((s) => ({ ...s, [key]: v }));
                    }}
                    className="rounded border border-slate-300 px-1 py-0.5"
                  />
                </label>
              ))}
            </div>
            <p className="mt-2 text-slate-600" role="status">
              {t(
                streetWalks.state === "failed"
                  ? "jp.walkNote"
                  : streetWalks.state === "loading"
                    ? "jp.walkStreetsLoading"
                    : "jp.walkStreets",
              )}
            </p>
            <p className="mt-1 text-slate-600">{t(heightsFailed ? "jp.slopeNoHeights" : "jp.slopeNote")}</p>
          </details>
        </div>
      </div>
    </div>
  );

  return panel ? createPortal(body, panel) : body;
}

/** Purpose: the heights of A and B a query carries, where known. */
function pointHeights(aZ: number | null, bZ: number | null) {
  return {
    ...(aZ !== null ? { from_elevation_m: aZ } : {}),
    ...(bZ !== null ? { to_elevation_m: bZ } : {}),
  };
}

/**
 * Purpose: the ground height at a point picked on the map, for timing walks on their slope.
 * Output: the height in metres, or null while it loads, where the terrain has no data, or when it failed.
 */
function usePointHeight(p: LonLat | null, fetchHeights: HeightFetcher): number | null {
  const [got, setGot] = useState<{ p: LonLat; z: number | null } | null>(null);
  useEffect(() => {
    if (!p) return;
    let alive = true;
    fetchHeights([p])
      .then(([z]) => alive && setGot({ p, z: typeof z === "number" && Number.isFinite(z) ? z : null }))
      .catch(() => alive && setGot({ p, z: null }));
    return () => {
      alive = false;
    };
  }, [p, fetchHeights]);
  return got && p && got.p === p ? got.z : null;
}
