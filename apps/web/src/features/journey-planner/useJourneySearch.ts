import { useEffect, useMemo, useRef, useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { tNow } from "../../i18n/i18n";
import { useAnswer } from "../../shell/useAnswer";
import type { FaresDoc } from "../fares/model";
import type { SchematicDoc } from "../schematic/common";
import type { SchematicNetwork } from "../schematic/lines";
import type { WalkEngineLoader, WalkTileFetcher } from "../walk/types";
import { parseClock } from "./format";
import { fetchHeightsByKey, type HeightFetcher, missingStopPoints, withStopHeights } from "./heights";
import {
  mergeTimetables,
  pluginLineTimetable,
  type PluginLineInput,
  prefixTimetable,
  streetLineTimetable,
  type StreetLineInput,
} from "./network";
import type { ParkValues } from "./projectSettings";
import { shortTrips } from "./shortTrips";
import { drawnStops, journeyFare, withStopFacts } from "./stations";
import type {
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
import { changeWalks, useParkRoutes, useStreetWalks } from "./walks";

const PROFILE_START = 4 * 3600;
const PROFILE_END = 25 * 3600;

/** What the planner answered for A, B and the time: journeys, or why there are none. */
interface Planned {
  plan: Plan | null;
  error: string | null;
}
const NOT_PLANNED: Planned = { plan: null, error: null };
const NO_PROFILE: ProfilePoint[] = [];
const NO_STOPS: Timetable["stops"] = [];

/** What the journey planner asks: the network, the project's values, and A, B, the time and the options. */
interface SearchInputs {
  streetLines: readonly StreetLineInput[];
  streetTimetables: readonly (Timetable | null)[] | undefined;
  railLines: Timetable | null;
  pluginLines: readonly PluginLineInput[];
  sameNameM: number;
  projectSettings: Partial<Settings> | undefined;
  loadPlanner: PlannerLoader;
  fetchHeights: HeightFetcher;
  loadWalk: WalkEngineLoader | null;
  fetchWalkTiles: WalkTileFetcher;
  stationNet: SchematicNetwork | null;
  schematic: SchematicDoc | null;
  fares: FaresDoc | null;
  parkValues: Record<ParkMode, ParkValues>;
  /** The lines and zones turned off in the network list (`street:<i>`, a plugin line's id, `zone:<id>`). */
  skipped: ReadonlySet<string>;
  useRailLines: boolean;
  a: LonLat | null;
  b: LonLat | null;
  mode: TimeMode;
  timeText: string;
  stepMin: number;
  stepFree: boolean;
  access: "walk" | ParkMode;
  /** The journey picked among the alternatives; set back to the first when the plan changes. */
  chosen: number;
  setChosen: (i: number) => void;
}

/**
 * Purpose: the journey planner's search: the timetable of the lines turned on, the ground heights of its stops
 * and of A and B, what the drawings record about the stops, the planner compiled from them, the walks along the
 * streets and the drive or ride to a park and ride station, the plan for A, B and the time, the journey time
 * through the day, the chosen journey and its fare.
 * Side effects: loads heights, the planner and the streets; disposes of the planners it made.
 */
export function useJourneySearch(q: SearchInputs) {
  const { streetLines, streetTimetables, railLines, pluginLines, sameNameM, projectSettings } = q;
  const { loadPlanner, fetchHeights, loadWalk, fetchWalkTiles, stationNet, schematic, fares, parkValues } = q;
  const { skipped, useRailLines, a, b, mode, timeText, stepMin, stepFree, access, chosen, setChosen } = q;
  const [engine, setEngine] = useState<PlannerEngine | null>(null);
  const [summary, setSummary] = useState<NetworkSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Each street line with its own ids, so two lines of the same name cannot collide.
  const street = useMemo(() => {
    const parts = streetLines.flatMap((l, i) => {
      const tt = skipped.has(`street:${i}`)
        ? null
        : streetTimetables
          ? (streetTimetables[i] ?? null)
          : streetLineTimetable(l);
      return tt ? [prefixTimetable(tt, `s${i}:`)] : [];
    });
    return parts.length ? mergeTimetables(parts) : null;
  }, [streetLines, streetTimetables, skipped]);
  const drawnRail = useMemo(
    () =>
      railLines && useRailLines && (railLines.trips.length || railLines.frequency_patterns?.length)
        ? prefixTimetable(railLines, "lines:")
        : null,
    [railLines, useRailLines],
  );
  const timetable: Timetable | null = useMemo(() => {
    const plugin = pluginLines.filter((l) => !skipped.has(l.id)).map((l) => pluginLineTimetable(l));
    const parts = [street, drawnRail, ...plugin].filter((p): p is Timetable => p !== null);
    return parts.length ? mergeTimetables(parts) : null;
  }, [street, drawnRail, pluginLines, skipped]);
  // Trips that end short of their line's usual end, with where they end (B084).
  const short = useMemo(() => shortTrips(timetable), [timetable]);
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
  }, [routed, sameNameM, projectSettings, stepFree, loadPlanner]);

  // The walks from A and to B along the streets; until they are loaded the planner's own estimate applies.
  // The walks at a change in the planned journeys follow once the plan names them.
  const [changes, setChanges] = useState<[string, string][]>([]);
  const effective = { ...projectSettings };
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
  useEffect(() => setChosen(0), [plan, setChosen]);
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

  // One ticket for the whole journey under the project's fare structure, changes free.
  const fare = useMemo(
    () =>
      journey && routed
        ? journeyFare(journey, routed, facts ?? new Map(), fareStructure, fares?.values)
        : null,
    [journey, routed, facts, fareStructure, fares?.values],
  );

  return {
    timetable,
    drawnRail,
    short,
    routed,
    heightsFailed,
    summary,
    error,
    effective,
    streetWalks,
    park,
    parkRoutes,
    parkFor,
    time,
    planned,
    plan,
    profile,
    journey,
    fare,
  };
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
