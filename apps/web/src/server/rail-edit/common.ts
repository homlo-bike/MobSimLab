/**
 * What the railway changes for agents (`railEdit.ts`, `railwayChange`) share: the build with terrain heights, what a
 * change gives back, the properties an agent may set, and the lookups of a station, track or line by its id, which
 * say what the railway has when it is not there.
 */
import { tNow } from "../../i18n/i18n";
import { ruleOfMessage } from "../../workspace/checkRules";
import { engineTextNow } from "../../i18n/engine";
import { namedReadError } from "../jsonWhere";
import { lineProblem, trainById, trainsFor, turnStations } from "../../features/railways/serviceLines";
import { MAX_LINE_TYPES } from "../../features/railways/lineFleet";
import { validNight } from "../../features/street-lines/serviceBands";
import { buildWithTerrain, type HeightsSource } from "../../features/railways/terrainTiles";
import type { JoinMade } from "../../features/railways/joinEnds";
import type { StreetTileFetcher } from "../../features/railways/streetsUnder";
import type {
  Level,
  LonLat,
  Network,
  Pi,
  RailEngine,
  RailView,
  ServiceLine,
  Station,
  TakeoverLine,
  Track,
} from "../../features/railways/types";
import type { PreferencesDoc } from "../../workspace/preferences";
import { TAKEOVER_KINDS, TAKEOVER_STATUSES, takenTest } from "../../features/railways/takeover";
import type {
  LineProps,
  RailArea,
  RailEditDone,
  RailFinding,
  StationProps,
  TakeoverAsk,
  TidiedMade,
  TrackProps,
} from "../railEdit";
import { MAX_FINDINGS } from "@shared/railFindings";

/** Most findings given back. */
export { MAX_FINDINGS };

/**
 * A new station this close to a drawn track's centre line goes on it, m: about the editor's 10 px snap, and inside
 * half a double track's station, so a station of another line beside the track is not taken onto it.
 */
export const STATION_ON_TRACK_M = 10;
/** A new station this close to a drawn track, and not on it, is turned along it when no rotation_deg is given, m. */
export const STATION_NEAR_TRACK_M = 30;
/** A rotation_deg within this of a track's direction (either way along it) is along the track, degrees. */
export const ALONG_TRACK_DEG = 15;

/** Purpose: the angle between two directions as lines (a station turned 180° lies along the same line), 0–90°. */
export function lineAngleDeg(a: number, b: number): number {
  const d = (((a - b) % 180) + 180) % 180;
  return Math.min(d, 180 - d);
}

/** Purpose: whether the findings list a build's issue (accepted ones and passes are left out). */
const listed = (i: RailView["issues"][number]) => !i.accepted && i.severity !== "ok";

/** Purpose: the findings of a build, errors first, then warnings, then information, accepted ones left out. */
export function railFindings(view: RailView, max = MAX_FINDINGS): (RailFinding & { key?: string })[] {
  const rank: Record<string, number> = { error: 0, warning: 1, info: 2, ok: 3 };
  return [...view.issues]
    .filter(listed)
    .sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9))
    .slice(0, max)
    .map((i) => ({
      severity: i.severity,
      text: engineTextNow({ text: i.text, msg: i.msg }),
      element: i.ref_id,
      at: i.at,
      ...(i.accept ? { accept: i.accept } : {}),
      ...(ruleOfMessage(i.msg?.key) ? { rule: ruleOfMessage(i.msg?.key) } : {}),
      // The engine message key, by which accept_rail_findings_by_rule picks the findings of one rule (Syria plan B2).
      ...(i.msg?.key ? { key: i.msg.key } : {}),
      ...(i.grouped ? { grouped: true as const } : {}),
    }));
}

export const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Longest a build on the server keeps asking for the street tiles under the railway, ms. A railway check waited
 * up to 40 s for each few tiles OpenStreetMap's Overpass was slow to give, and ran into the 300 s limit (SYR-B1);
 * the tiles left out are named in the answer and asked for again on the next build.
 */
export const STREETS_BUDGET_MS = 60_000;

/**
 * Purpose: build a railway with its terrain heights, as the editor does, and with `streets` the streets under it
 * for its level crossings. Output: the view, why the heights did not load (null when they did; the build is then
 * without them) and why some street tiles did not load (null when they all did).
 */
export async function buildIt(
  e: RailEngine,
  doc: Network,
  heights: HeightsSource,
  streets?: StreetTileFetcher,
): Promise<{ view: RailView; terrain: string | null; streets: string | null }> {
  let failed: string | null = null;
  try {
    const under = streets
      ? { fetch: streets, budgetMs: STREETS_BUDGET_MS, failed: (why: string) => (failed = why) }
      : undefined;
    return { view: await buildWithTerrain(e, doc, heights, under), terrain: null, streets: failed };
  } catch (err) {
    return {
      view: e.build(doc, null),
      terrain: err instanceof Error ? err.message : String(err),
      streets: null,
    };
  }
}

/**
 * Purpose: the engine, refusing a railway it cannot read with the element named (a station or track point
 * without its x, ...), not only the reader's position in the JSON text, so an agent can fix the document.
 */
export function naming(e: RailEngine): RailEngine {
  const build = e.build.bind(e);
  e.build = (doc, draft) => {
    try {
      return build(doc, draft);
    } catch (err) {
      throw new Error(namedReadError(doc, err), { cause: err });
    }
  };
  const lines = e.buildLines?.bind(e);
  if (lines)
    e.buildLines = (doc) => {
      try {
        return lines(doc);
      } catch (err) {
        throw new Error(namedReadError(doc, err), { cause: err });
      }
    };
  return e;
}

/** Purpose: what the change and its build give back. */
export function done(
  doc: Network,
  view: RailView,
  terrain: string | null,
  made: number | string | null,
  reach: { line: string; problem: string }[] = [],
  max = MAX_FINDINGS,
): RailEditDone {
  return {
    doc,
    made,
    summary: {
      stations: doc.stations.length,
      tracks: doc.tracks.length,
      lines: doc.lines?.length ?? 0,
      track_km: round(view.counts.track_km),
      route_km: round(view.counts.route_km),
      errors: view.counts.errors,
      warnings: view.counts.warnings,
    },
    findings: railFindings(view, max),
    ...(view.issues.filter(listed).length > max ? { truncated: true } : {}),
    line_problems: [
      ...(doc.lines ?? []).flatMap((l) => {
        const p = lineProblem(doc, l);
        return p ? [{ line: l.name, problem: tNow(p) }] : [];
      }),
      ...reach,
    ],
    terrain,
  };
}

/**
 * Purpose: set what the project does with a track when asked: new construction drops `existing_track`, an existing
 * railway sets it. Output: the track, unchanged without the ask.
 */
export function withConstruction(t: Track, construction: TrackProps["construction"]): Track {
  if (!construction) return t;
  if (construction !== "new") return { ...t, existing_track: construction };
  const out = { ...t };
  delete out.existing_track;
  return out;
}

/** Purpose: copy the properties given onto an object, leaving the others as they are. */
export function setProps<T extends object>(o: T, props: Partial<T>): T {
  const out = { ...o };
  for (const [k, v] of Object.entries(props)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

export const TRACK_KEYS = [
  "name",
  "tracks",
  "level",
  "power",
  "use",
  "bed",
  "tunnel",
  "structure",
  "existing",
  "land",
  "mode",
  "note",
  "radius_start_m",
  "radius_end_m",
  "lead_start_m",
  "lead_end_m",
  "directions",
  "storage_role",
  "renews_existing",
  "single",
  "structures",
] as const satisfies readonly (keyof TrackProps)[];
export const STATION_KEYS = [
  "name",
  "rotation_deg",
  "level",
  "side_platforms",
  "island_platforms",
  "platform_length_m",
  "mode",
  "features",
  "existing",
  "note",
  "curve_radius_m",
  "ends",
] as const satisfies readonly (keyof StationProps)[];
export const LINE_KEYS = [
  "name",
  "color",
  "stations",
  "vehicle",
  "units",
  "other_vehicles",
  "first_min",
  "last_min",
  "peak_headway_min",
  "offpeak_headway_min",
  "dwell_s",
  "turnback_min",
  "reverse_at",
  "recovery_share",
  "bands",
  "short_turns",
] as const satisfies readonly (keyof LineProps)[];

export const pickKeys = <K extends string>(ask: Partial<Record<K, unknown>>, keys: readonly K[]) =>
  Object.fromEntries(keys.filter((k) => ask[k] !== undefined).map((k) => [k, ask[k]]));

/**
 * One railway change being made: the engine, the project's preferences and OSM railways, the railway as changed so
 * far, and what the change made. The handlers of each kind of change read and set it.
 */
export interface Change {
  e: RailEngine;
  prefs: PreferencesDoc | null;
  osm: RailArea | null;
  doc: Network;
  made: number | string | null;
  madeIds: number[] | undefined;
  skipped: number[];
  joinMade: JoinMade | null;
  /** What `tidy_m` did to a track: how many points it dropped and how far the line moved at most, m. */
  tidied?: TidiedMade;
}

/** Purpose: a map position in the railway's local metres. */
export const local = (c: Change, ll: LonLat): [number, number] => c.e.toLocal(c.doc.origin, ll);
/** Purpose: the station with this id, or an error naming the railway's stations. */
export const station = (c: Change, id: number): Station => {
  const s = c.doc.stations.find((x) => x.id === id);
  if (!s)
    throw new Error(
      `the railway has no station ${id}; its stations are: ${c.doc.stations.map((x) => `${x.id} ${x.name}`).join(", ") || "none"}`,
    );
  return s;
};
/** Purpose: the track with this id, or an error naming the railway's tracks. */
export const track = (c: Change, id: number): Track => {
  const t = c.doc.tracks.find((x) => x.id === id);
  if (!t)
    throw new Error(
      `the railway has no track ${id}; its tracks are: ${c.doc.tracks.map((x) => `${x.id}${x.name ? ` ${x.name}` : ""}`).join(", ") || "none"}`,
    );
  return t;
};
/** Purpose: the service line with this id, or the one line with this name, or an error naming the lines. */
export const line = (c: Change, key: string): ServiceLine => {
  const lines = c.doc.lines ?? [];
  const l =
    lines.find((x) => x.id === key) ??
    (lines.filter((x) => x.name.toLowerCase() === key.trim().toLowerCase()).length === 1
      ? lines.find((x) => x.name.toLowerCase() === key.trim().toLowerCase())
      : undefined);
  if (!l)
    throw new Error(
      `the railway has no service line "${key}"; its lines are: ${lines.map((x) => `${x.name} (${x.id})`).join(", ") || "none"}`,
    );
  return l;
};
// A station needs a platform: refused rather than built with one the agent did not ask for.
/** Purpose: refuse a station with no platform: a station needs at least one. */
export const checkPlatforms = (c: Change, id: number) => {
  const s = station(c, id);
  if (s.side_platforms + s.island_platforms === 0)
    throw new Error(
      "a station needs at least one platform: give it side_platforms (1 or 2) or island_platforms (1 or more)",
    );
};
/** Purpose: refuse a service line the timetables cannot run, with why. */
export const checkLine = (c: Change, l: ServiceLine) => {
  if (l.stations.length < 2)
    throw new Error("a service line needs at least two stations: give them in stations");
  for (const id of l.stations) station(c, id);
  if (l.vehicle && !trainById(l.vehicle))
    throw new Error(
      `no train "${l.vehicle}" in the catalogue; trains of this mode: ${trainsFor(c.doc.mode)
        .map((t) => t.id)
        .join(", ")}`,
    );
  for (const o of l.other_vehicles ?? []) {
    if (!trainById(o.vehicle))
      throw new Error(
        `no train "${o.vehicle}" in the catalogue; trains of this mode: ${trainsFor(c.doc.mode)
          .map((t) => t.id)
          .join(", ")}`,
      );
    if (!(Number.isInteger(o.trains) && o.trains >= 1))
      throw new Error("each other vehicle's trains is a whole number from 1");
  }
  if ((l.other_vehicles ?? []).length > MAX_LINE_TYPES - 1)
    throw new Error(`a line runs at most ${MAX_LINE_TYPES} train types, the main one included`);
  if (l.color && !/^#[0-9a-fA-F]{6}$/.test(l.color)) throw new Error("color is #rrggbb, for example #1d4ed8");
  for (const b of l.bands ?? [])
    if (!validNight(b))
      throw new Error(
        "a band needs a start and an end that differ, within the day, and a headway of at least a minute",
      );
  const turnAt = turnStations(l);
  for (const s of l.short_turns ?? []) {
    if (!turnAt.includes(s.at))
      throw new Error(
        `a short turn's station must be one of the line's stations after the first terminal and before the last one and the first reversal: ${turnAt.join(", ") || "the line has none"}`,
      );
    const t = s.trips;
    const ok =
      "every" in t
        ? [2, 3, 4].includes(t.every)
        : "share" in t
          ? t.share > 0 && t.share <= 1
          : Number.isFinite(t.fromMin) && Number.isFinite(t.toMin) && t.toMin > t.fromMin;
    if (!ok)
      throw new Error(
        "a short turn takes every 2, 3 or 4, a share above 0 up to 1, or window_from_min and window_to_min with the end after the start",
      );
  }
};
// An empty list of bands or short turns removes them.
export const tidy = (l: ServiceLine): ServiceLine => {
  const out = { ...l };
  if (out.bands && !out.bands.length) delete out.bands;
  if (out.short_turns && !out.short_turns.length) delete out.short_turns;
  if (out.other_vehicles && !out.other_vehicles.length) delete out.other_vehicles;
  return out;
};
/** Purpose: via points as a track's corner points in local metres, at the track's level. */
export const points = (c: Change, via: LonLat[] | undefined, level: Level): Pi[] =>
  (via ?? []).map((ll) => {
    const [x, y] = local(c, ll);
    return { x, y, level };
  });

/**
 * Purpose: the existing lines the take-over tool offers on a drawing: the railways of the import inside the
 * project area that the filters keep, without those the drawing has taken over. Call with the import's railways
 * added to the engine.
 */
export function linesOnOffer(
  e: RailEngine,
  doc: Network,
  area: readonly (readonly LonLat[])[],
  ask: TakeoverAsk,
): TakeoverLine[] {
  if (!e.takeoverLines) throw new Error("this engine cannot take existing railways over");
  const taken = takenTest(doc);
  return e
    .takeoverLines(doc.origin, area, {
      statuses: ask.statuses ?? [...TAKEOVER_STATUSES],
      kinds: ask.kinds ?? [...TAKEOVER_KINDS],
    })
    .filter((l) => !taken(l));
}
