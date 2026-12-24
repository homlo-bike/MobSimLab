/**
 * The railway tool's edits for agents (batch 5): stations, tracks and service lines changed the way the Create
 * tab's railway tool changes them, with its own document functions (`doc.ts`, `serviceLines.ts`, `trackEnds.ts`)
 * and its engine, which places a track's connections at a station end and works out its leads. Each edit builds
 * the railway with its terrain heights and gives the tool's findings, as its Checks list shows them.
 */
import { needsPins, pinSwitches } from "../features/railways/switchPins";
import { tNow } from "../i18n/i18n";
import { ruleOfMessage } from "../workspace/checkRules";
import { engineTextNow, type EngineText } from "../i18n/engine";
import { pickConnection } from "../features/railways/connectionPick";
import {
  acceptFinding,
  acceptFindings,
  addChangeover,
  addSignal,
  addStation,
  addSwitch,
  autoLeads,
  deleteElement,
  emptyNetwork,
  fallbackStationName,
  kindOf,
  type LeadRule,
  nextId,
  type LocalConnection,
  newTrack,
  rememberIds,
  resetSignals,
  turnoutFacingBranch,
  update,
  updateChangeover,
  updateSignal,
  withdrawFinding,
} from "../features/railways/doc";
import { sameAnchor } from "../features/railways/editorState";
import { joinEnds, type JoinMade } from "../features/railways/joinEnds";
import { loadRailEngine } from "../features/railways/engine";
import { namedReadError } from "./jsonWhere";
import {
  addLine,
  lineProblem,
  removeLine,
  trainById,
  trainsFor,
  turnStations,
  updateLine,
} from "../features/railways/serviceLines";
import { MAX_LINE_TYPES } from "../features/railways/lineFleet";
import { type NightBand, validNight } from "../features/street-lines/serviceBands";
import { buildWithTerrain, type HeightsSource } from "../features/railways/terrainTiles";
import { freeTrackEnds, joinAtFreeEnds } from "../features/railways/trackEnds";
import { editViewOf, stationOnTrack, trackHeadingDeg } from "../features/railways/trackEdit";
import {
  mergeAtFreeEnds,
  mergeLengthM,
  mergeTurnout,
  stationStub,
  stubLengthM,
  withoutMerges,
} from "../features/railways/merges";
import { addCrossoverBetween, crossoverBetween, type LadderStep } from "../features/railways/crossoverLink";
import {
  lineKey,
  TAKEOVER_KINDS,
  TAKEOVER_STATUSES,
  takenTracks,
  takenTest,
  takenWays,
  takeOver,
} from "../features/railways/takeover";
import { publishedLinePaths } from "../features/railways/linePaths";
import { loadAllTerrain } from "../features/railways/terrainTiles";
import { tripName } from "../features/railways/timeDistance";
import type { StreetTileFetcher } from "../features/railways/streetsUnder";
import { type DayPublications, dayEngineLines, publishOptionsFrom } from "../features/timetables/railPublish";
import { calendarFrom, DAY_TYPES } from "../workspace/calendar";
import type {
  AcceptAt,
  Anchor,
  Bed,
  ExistingTrack,
  Level,
  LonLat,
  Network,
  OsmChange,
  Pi,
  Power,
  RailEngine,
  RailMode,
  RailView,
  RailShortTurn,
  OtherVehicle,
  ServiceLine,
  SignalKind,
  Station,
  StationEnd,
  StorageRole,
  Structure,
  StructureSpan,
  SwitchKind,
  TakeoverLine,
  Track,
  TrackHit,
  TrackUse,
  TunnelMethod,
  Yard,
} from "../features/railways/types";
import type { Changeover } from "../features/railways/types";
import { vehiclesOffFrom, type PreferencesDoc } from "../workspace/preferences";

/** One end of a track an agent draws: a station (the end facing the track), or a point on the map. */
export type TrackEndAsk =
  | { station: number; station_tracks?: number[] }
  | { lonlat: LonLat }
  | { switch: number; leg?: number }
  | { track: number; end: "start" | "end"; line?: 0 | 1 };

/** The properties of a track an agent may set. */
export interface TrackProps {
  name?: string;
  tracks?: 1 | 2;
  level?: Level;
  power?: Power;
  use?: TrackUse;
  bed?: Bed;
  tunnel?: TunnelMethod;
  structure?: Structure;
  existing?: boolean;
  land?: boolean;
  mode?: RailMode | null;
  note?: string;
  radius_start_m?: number | null;
  radius_end_m?: number | null;
  lead_start_m?: number;
  lead_end_m?: number;
  directions?: ("forward" | "back" | "both")[];
  storage_role?: StorageRole | null;
  renews_existing?: boolean;
  /** New construction, or what the project does to the existing railway the track is (`existing_track`). */
  construction?: "new" | ExistingTrack;
  single?: [number, number][];
  structures?: StructureSpan[];
}

/** A corner point of a track with its own curve, as the track inspector sets it. */
export interface CornerAsk {
  lonlat: LonLat;
  radius_m?: number | null;
  transition_m?: number | null;
  level?: Level | null;
}

/** The properties of a station an agent may set. */
export interface StationProps {
  name?: string;
  lonlat?: LonLat;
  rotation_deg?: number;
  level?: Level;
  side_platforms?: number;
  island_platforms?: number;
  platform_length_m?: number;
  mode?: RailMode | null;
  features?: string[];
  existing?: boolean;
  note?: string;
  curve_radius_m?: number | null;
  ends?: [StationEnd, StationEnd];
}

/** The properties of a service line an agent may set. */
export interface LineProps {
  name?: string;
  color?: string;
  stations?: number[];
  vehicle?: string;
  units?: number;
  /** Other train types of a mixed fleet, each on a share of the trains; [] makes the line one type again. */
  other_vehicles?: OtherVehicle[];
  first_min?: number;
  last_min?: number;
  peak_headway_min?: number;
  offpeak_headway_min?: number;
  dwell_s?: number | null;
  turnback_min?: number | null;
  reverse_at?: number[];
  recovery_share?: number | null;
  /** Service bands (evening, night, ...); [] removes them. */
  bands?: NightBand[];
  /** Short turns; [] removes them. */
  short_turns?: RailShortTurn[];
}

/** A change to the railway an agent asks for, as the railway tool makes it. */
export type RailEditAsk =
  | ({ action: "add_station"; lonlat: LonLat; network_mode?: RailMode } & StationProps)
  | ({ action: "change_station"; station: number } & StationProps)
  | ({ action: "add_track"; from: TrackEndAsk; to: TrackEndAsk; via?: LonLat[] } & TrackProps)
  | ({
      action: "change_track";
      track: number;
      via?: LonLat[];
      corners?: CornerAsk[];
      start_station_tracks?: number[];
      end_station_tracks?: number[];
    } & TrackProps)
  | { action: "remove"; id: number }
  | { action: "add_switch"; kind: SwitchKind; near: LonLat; element?: string; side?: 1 | -1; note?: string }
  | { action: "add_crossovers"; near: LonLat[]; element?: string; note?: string }
  | {
      action: "change_switch";
      switch: number;
      element?: string;
      side?: 1 | -1;
      direction?: 1 | -1;
      flip?: boolean;
      along_m?: number;
      note?: string;
    }
  | {
      action: "add_signal";
      near: LonLat;
      kind?: SignalKind;
      facing?: 1 | -1;
      name?: string;
      speed_kmh?: number | null;
    }
  | {
      action: "change_signal";
      signal: number;
      near?: LonLat;
      kind?: SignalKind;
      facing?: 1 | -1;
      name?: string;
      speed_kmh?: number | null;
    }
  | { action: "reset_signals" }
  | {
      action: "set_yard";
      yard?: number;
      name?: string;
      tracks?: number[];
      charging?: boolean;
      cleaning?: boolean;
    }
  | { action: "remove_yard"; yard: number }
  | { action: "set_slip"; crossing: string; element: string | null; side?: number }
  | { action: "accept_finding"; finding: AcceptAt; reason: string }
  | { action: "accept_findings"; findings: (AcceptAt & { reason: string })[] }
  | { action: "add_changeover"; near: LonLat; name?: string; modes?: RailMode[]; vehicles?: string[] }
  | {
      action: "change_changeover";
      changeover: number;
      near?: LonLat;
      name?: string;
      modes?: RailMode[];
      vehicles?: string[];
    }
  | { action: "withdraw_finding"; finding: AcceptAt }
  | ({ action: "add_line" } & LineProps)
  | ({ action: "change_line"; line: string } & LineProps)
  | { action: "remove_line"; line: string }
  | ({ action: "take_over" } & TakeoverAsk)
  | { action: "join_ends"; tracks?: number[] };

/** Which existing railways of the project's OSM import an agent takes over, as the tool's filters choose them. */
export interface TakeoverAsk {
  /** OSM statuses to take (`active`, `construction`, `disused`, `abandoned`, `preserved`); absent: all. */
  statuses?: string[];
  /** OSM railway kinds to take (`rail`, `narrow_gauge`, `light_rail`, `tram`, `subway`); absent: all. */
  kinds?: string[];
  /** Only these lines (their keys from `railwayExisting`); absent: every line the filters keep. */
  lines?: number[];
  /** One mode for all; absent or null: each line's own, proposed from OSM. */
  mode?: RailMode | null;
}

/** Every railway of the project's OSM import, the import's ID and the project area's rings. */
export interface RailArea {
  xml: string;
  /** The OSM import the railways come from; null when they were read live (the project has no import). */
  importId: string | null;
  area: LonLat[][];
}

/** Purpose: the middle of the project area's box, as the origin of a new drawing; null without an area. */
function areaMiddle(area: readonly (readonly LonLat[])[]): LonLat | null {
  const pts = area.flat();
  if (!pts.length) return null;
  const lon = pts.map((p) => p[0]);
  const lat = pts.map((p) => p[1]);
  return [(Math.min(...lon) + Math.max(...lon)) / 2, (Math.min(...lat) + Math.max(...lat)) / 2];
}

/**
 * Purpose: the existing lines the take-over tool offers on a drawing: the railways of the import inside the
 * project area that the filters keep, without those the drawing has taken over. Call with the import's railways
 * added to the engine.
 */
function linesOnOffer(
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

/** A finding of the railway tool. */
export interface RailFinding {
  severity: string;
  text: string;
  /** The station, track or switch it is about. */
  element: number | null;
  at: LonLat | null;
  /** Present when the finding may be accepted with a reason (accept_finding): pass it as it is. */
  accept?: AcceptAt;
  /** The design rule it belongs to (checkRules.ts), when it is one: the project can turn it off in Checks. */
  rule?: string;
}

/** Which of a railway's findings to give, and from where (check_railway's findings in pieces). */
export interface FindingsPage {
  /** Position of the first finding to give, in the order errors, warnings, information (default 0). */
  from?: number;
  /** How many to give (default MAX_FINDINGS). */
  count?: number;
  /** Only findings about these stations, tracks or switches. */
  elements?: number[];
  /** Only findings of these severities. */
  severity?: string[];
  /** Only findings within this box: [west, south, east, north] in degrees. */
  within?: [number, number, number, number];
}

/**
 * Purpose: the findings an agent asked for, from all of a railway's findings (errors first): those about the given
 * elements, of the given severities and within the box, from position `from`, `count` of them.
 * Output: the findings, how many match, and where the next piece starts (absent at the end).
 */
export function pageFindings(
  all: readonly RailFinding[],
  p: FindingsPage,
): { findings: RailFinding[]; total: number; from: number; next_from?: number } {
  const elements = p.elements?.length ? new Set(p.elements) : null;
  const severity = p.severity?.length ? new Set(p.severity) : null;
  const box = p.within;
  const match = all.filter(
    (f) =>
      (!elements || (f.element !== null && elements.has(f.element))) &&
      (!severity || severity.has(f.severity)) &&
      (!box || (!!f.at && f.at[0] >= box[0] && f.at[1] >= box[1] && f.at[0] <= box[2] && f.at[1] <= box[3])),
  );
  const from = p.from ?? 0;
  const end = Math.min(match.length, from + (p.count ?? MAX_FINDINGS));
  return {
    findings: match.slice(from, end),
    total: match.length,
    from,
    ...(end < match.length ? { next_from: end } : {}),
  };
}

/** What a railway change gives: the whole new document to save and the railway tool's view of it. */
export interface RailEditDone {
  doc: Network;
  /** The id of the station, track or line made (a track joined to another takes that one's id), or null. */
  made: number | string | null;
  summary: {
    stations: number;
    tracks: number;
    lines: number;
    track_km: number;
    route_km: number;
    errors: number;
    warnings: number;
  };
  /** The railway tool's findings, errors first, at most `MAX_FINDINGS`. */
  findings: RailFinding[];
  /** Set when the findings were cut to `MAX_FINDINGS`: the summary still counts them all. */
  truncated?: boolean;
  /** A service line the timetables cannot run yet, with why. */
  line_problems: { line: string; problem: string }[];
  /** Why the ground heights did not load, or null: gradients and levels are then checked without them. */
  terrain: string | null;
  /** Every track a take-over made, or every track between the turnouts of a crossover ladder, when it made several. */
  made_ids?: number[];
  /** Keys a take-over was given that no line on offer has (taken over since they were listed): left out. */
  skipped?: number[];
  /** Track ends a take-over or a join joined: pairs of tracks made one track, and switches added. */
  joined?: JoinMade;
}

/** An existing line on offer to take over, for an agent. */
export interface RailExistingLine {
  /** Its key: pass it to take over only some lines. */
  key: number;
  name: string;
  kind: string;
  status: string;
  /** `siding`, `yard`, `spur` or `crossover`; empty for a running line. */
  service: string;
  usage: string;
  proposed_mode: RailMode;
  tracks: 1 | 2;
  length_km: number;
  gauge_mm: number | null;
  electrified: string;
  maxspeed_kmh: number | null;
  /** What OSM does not say and the mode fills in. */
  guessed: string[];
  /** Largest distance from the OSM line to the fitted alignment, m. */
  max_offset_m: number;
  osm_ways: number;
  /** Its two ends, [lon, lat]. */
  from: LonLat;
  to: LonLat;
}

/** What the take-over tool offers on the project, for an agent. */
export interface RailExisting {
  /** Null when the railways were read live from OpenStreetMap (the project has no import). */
  osm_import: string | null;
  /** The lines the filters keep, at most `limit`, longest first. */
  lines: RailExistingLine[];
  /** How many lines the filters keep, and their length. */
  total: number;
  total_km: number;
  /** What changed in OSM under tracks taken over before, as the railway panel lists it. */
  osm_changes: (OsmChange & { name: string })[];
}

/**
 * Purpose: the existing railways the railway tool's "Take over existing railway" offers on the project, with its
 * status and kind filters, and what changed in OSM under the tracks taken over before (as the railway panel
 * lists it after an OSM refresh; nothing is changed). Inputs: the saved railway (null when none), the filters and
 * how many lines to list, and the project's OSM import. Output: null without an import.
 */
export async function railwayExisting(
  railway: Network | null,
  ask: { statuses?: string[]; kinds?: string[]; limit?: number },
  railArea: () => Promise<RailArea | null>,
): Promise<RailExisting | null> {
  const osm = await railArea();
  if (!osm) return null;
  const e = naming(await loadRailEngine());
  try {
    e.addRailTile(osm.xml);
    const origin = railway?.origin ?? areaMiddle(osm.area) ?? [0, 0];
    const doc = railway ?? emptyNetwork("metro", origin);
    const offer = linesOnOffer(e, doc, osm.area, ask).sort((a, b) => b.length_m - a.length_m);
    const ends = (l: TakeoverLine): [LonLat, LonLat] => [
      l.osm_lonlat[0]!,
      l.osm_lonlat[l.osm_lonlat.length - 1]!,
    ];
    const tracks = takenTracks(doc);
    const changes =
      tracks.length && e.takeoverChanges ? e.takeoverChanges(osm.xml, tracks, [...takenWays(doc)]) : [];
    return {
      osm_import: osm.importId,
      lines: offer.slice(0, ask.limit ?? 200).map((l) => ({
        key: lineKey(l),
        name: l.name,
        kind: l.kind,
        status: l.status,
        service: l.service,
        usage: l.usage,
        proposed_mode: l.mode,
        tracks: l.tracks,
        length_km: round(l.length_m / 1000, 3),
        gauge_mm: l.gauge_mm,
        electrified: l.electrified,
        maxspeed_kmh: l.maxspeed_kmh,
        guessed: l.guessed,
        max_offset_m: round(l.max_offset_m, 1),
        osm_ways: l.ways.length,
        from: ends(l)[0],
        to: ends(l)[1],
      })),
      total: offer.length,
      total_km: round(offer.reduce((s, l) => s + l.length_m, 0) / 1000, 1),
      osm_changes: changes.map((c) => ({ ...c, name: doc.tracks.find((t) => t.id === c.track)?.name ?? "" })),
    };
  } finally {
    e.dispose();
  }
}

/** Most findings given back. */
export const MAX_FINDINGS = 60;

/**
 * A new station this close to a drawn track's centre line goes on it, m: about the editor's 10 px snap, and inside
 * half a double track's station, so a station of another line beside the track is not taken onto it.
 */
export const STATION_ON_TRACK_M = 10;
/** A new station this close to a drawn track, and not on it, is turned along it when no rotation_deg is given, m. */
export const STATION_NEAR_TRACK_M = 30;
/** A rotation_deg within this of a track's direction (either way along it) is along the track, degrees. */
const ALONG_TRACK_DEG = 15;

/** Purpose: the angle between two directions as lines (a station turned 180° lies along the same line), 0–90°. */
function lineAngleDeg(a: number, b: number): number {
  const d = (((a - b) % 180) + 180) % 180;
  return Math.min(d, 180 - d);
}

/** Purpose: whether the findings list a build's issue (accepted ones and passes are left out). */
const listed = (i: RailView["issues"][number]) => !i.accepted && i.severity !== "ok";

/** Purpose: the findings of a build, errors first, then warnings, then information, accepted ones left out. */
export function railFindings(view: RailView, max = MAX_FINDINGS): RailFinding[] {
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
    }));
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Purpose: build a railway with its terrain heights, as the editor does, and with `streets` the streets under it
 * for its level crossings. Output: the view, why the heights did not load (null when they did; the build is then
 * without them) and why some street tiles did not load (null when they all did).
 */
async function buildIt(
  e: RailEngine,
  doc: Network,
  heights: HeightsSource,
  streets?: StreetTileFetcher,
): Promise<{ view: RailView; terrain: string | null; streets: string | null }> {
  let failed: string | null = null;
  try {
    const under = streets ? { fetch: streets, failed: (why: string) => (failed = why) } : undefined;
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
 * Purpose: refuse a switch aimed at an abandoned track. Abandoned tracks are drawn only, so the nearest track in use
 * was taken instead, up to 30 m away (Syria, 23 Dec: two turnouts meant for abandoned track 688 went onto track 966).
 * Inputs: the engine after a build, the point, the track in use found there, and how the point is named.
 * Side effects: throws when an abandoned track is nearer to the point than the track in use, or the only one.
 */
function notAbandoned(e: RailEngine, at: LonLat, hit: TrackHit | null, what: string): void {
  const gone = e.nearestAbandoned?.(at, 30);
  if (!gone || (hit && hit.distance <= gone.distance)) return;
  throw new Error(
    `${what} is on abandoned track ${gone.track}, which is drawn only and takes no switches: ` +
      `change its construction (change_rail_track) first, or give a point on a track in use`,
  );
}

/**
 * Purpose: the engine, refusing a railway it cannot read with the element named (a station or track point
 * without its x, ...), not only the reader's position in the JSON text, so an agent can fix the document.
 */
function naming(e: RailEngine): RailEngine {
  const build = e.build.bind(e);
  e.build = (doc, draft) => {
    try {
      return build(doc, draft);
    } catch (err) {
      throw new Error(namedReadError(doc, err), { cause: err });
    }
  };
  return e;
}

/** Purpose: what the change and its build give back. */
function done(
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
function withConstruction(t: Track, construction: TrackProps["construction"]): Track {
  if (!construction) return t;
  if (construction !== "new") return { ...t, existing_track: construction };
  const out = { ...t };
  delete out.existing_track;
  return out;
}

/** Purpose: copy the properties given onto an object, leaving the others as they are. */
function setProps<T extends object>(o: T, props: Partial<T>): T {
  const out = { ...o };
  for (const [k, v] of Object.entries(props)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

const TRACK_KEYS = [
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
const STATION_KEYS = [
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
const LINE_KEYS = [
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

const pickKeys = <K extends string>(ask: Partial<Record<K, unknown>>, keys: readonly K[]) =>
  Object.fromEntries(keys.filter((k) => ask[k] !== undefined).map((k) => [k, ask[k]]));

/**
 * Purpose: a system changeover point with the name, systems and vehicles an agent gave; an empty list clears the
 * systems or vehicles (then those of the tracks that join there may pass).
 */
function changeoverProps(
  c: Changeover,
  ask: { name?: string; modes?: RailMode[]; vehicles?: string[] },
): Changeover {
  const out: Changeover = { ...c, ...(ask.name !== undefined ? { name: ask.name.trim() } : {}) };
  if (ask.modes !== undefined) {
    if (ask.modes.length) out.modes = [...new Set(ask.modes)];
    else delete out.modes;
  }
  if (ask.vehicles !== undefined) {
    for (const v of ask.vehicles)
      if (!trainById(v))
        throw new Error(`no train "${v}" in the catalogue; check_railway's builds_with lists them`);
    if (ask.vehicles.length) out.vehicles = [...new Set(ask.vehicles)];
    else delete out.vehicles;
  }
  return out;
}

/**
 * Purpose: change the project's railway as the railway tool does, for an agent: add or change a station (placed
 * by its map position), draw a track between stations or map points (the tool picks the station end and the
 * station tracks that face it, and works out the straight leads), change a track's properties or corner points,
 * remove a station, track or switch (tracks keep their shape where a station goes), and add, change or remove a
 * service line. The railway is then built with its terrain heights for the tool's findings.
 * Inputs: the saved railway (null when none) and project preferences; the change; the terrain heights.
 * Output: the new document to save, the id made, and the tool's findings. Call with the rail engine loaded and
 * the project's rail rules set.
 * Errors: a message for the agent when a station, track or line is not there, or a station end cannot take the
 * track.
 */
export async function railwayChange(
  railway: Network | null,
  prefs: PreferencesDoc | null,
  ask: RailEditAsk,
  heights: HeightsSource,
  railArea?: () => Promise<RailArea | null>,
): Promise<RailEditDone> {
  const e = naming(await loadRailEngine());
  try {
    // Taking existing railways over reads the project's OSM import first.
    let osm: RailArea | null = null;
    if (ask.action === "take_over") {
      osm = railArea ? await railArea() : null;
      if (!osm)
        throw new Error(
          "the project has no OpenStreetMap import to take existing railways over from, and its area is missing or too large to read them live; set the area (set_project_area) or import it (import_osm)",
        );
      e.addRailTile(osm.xml);
    }
    let doc: Network;
    if (!railway || (!railway.stations.length && !railway.tracks.length && !(railway.lines?.length ?? 0))) {
      const first =
        ask.action === "add_station"
          ? ask.lonlat
          : ask.action === "add_track"
            ? endLonLat(ask.from)
            : osm
              ? areaMiddle(osm.area)
              : null;
      if (!first) throw new Error("the project has no railway yet: add a station or a track first");
      doc =
        railway && railway.stations.length + railway.tracks.length === 0 && railway.origin
          ? {
              ...railway,
              ...(ask.action === "add_station" && ask.network_mode ? { mode: ask.network_mode } : {}),
            }
          : emptyNetwork(
              (ask.action === "add_station" && ask.network_mode) ||
                (ask.action === "take_over" && ask.mode) ||
                "metro",
              first,
            );
    } else doc = structuredClone(railway);
    // The switches pinned where they are now, before the change: a change to a track's curves (its mode, a
    // radius, a point) then leaves the switches on it where they were (switchPins.ts).
    // From the same build as the tool's findings (terrain heights, streets), as the editor builds it.
    if (needsPins(doc)) doc = pinSwitches(doc, (await buildIt(e, doc, heights)).view);
    const before = railway;
    const local = (ll: LonLat): [number, number] => e.toLocal(doc.origin, ll);
    const station = (id: number): Station => {
      const s = doc.stations.find((x) => x.id === id);
      if (!s)
        throw new Error(
          `the railway has no station ${id}; its stations are: ${doc.stations.map((x) => `${x.id} ${x.name}`).join(", ") || "none"}`,
        );
      return s;
    };
    const track = (id: number): Track => {
      const t = doc.tracks.find((x) => x.id === id);
      if (!t)
        throw new Error(
          `the railway has no track ${id}; its tracks are: ${doc.tracks.map((x) => `${x.id}${x.name ? ` ${x.name}` : ""}`).join(", ") || "none"}`,
        );
      return t;
    };
    const line = (key: string): ServiceLine => {
      const lines = doc.lines ?? [];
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
    const checkPlatforms = (id: number) => {
      const s = station(id);
      if (s.side_platforms + s.island_platforms === 0)
        throw new Error(
          "a station needs at least one platform: give it side_platforms (1 or 2) or island_platforms (1 or more)",
        );
    };
    const checkLine = (l: ServiceLine) => {
      if (l.stations.length < 2)
        throw new Error("a service line needs at least two stations: give them in stations");
      for (const id of l.stations) station(id);
      if (l.vehicle && !trainById(l.vehicle))
        throw new Error(
          `no train "${l.vehicle}" in the catalogue; trains of this mode: ${trainsFor(doc.mode)
            .map((t) => t.id)
            .join(", ")}`,
        );
      for (const o of l.other_vehicles ?? []) {
        if (!trainById(o.vehicle))
          throw new Error(
            `no train "${o.vehicle}" in the catalogue; trains of this mode: ${trainsFor(doc.mode)
              .map((t) => t.id)
              .join(", ")}`,
          );
        if (!(Number.isInteger(o.trains) && o.trains >= 1))
          throw new Error("each other vehicle's trains is a whole number from 1");
      }
      if ((l.other_vehicles ?? []).length > MAX_LINE_TYPES - 1)
        throw new Error(`a line runs at most ${MAX_LINE_TYPES} train types, the main one included`);
      if (l.color && !/^#[0-9a-fA-F]{6}$/.test(l.color))
        throw new Error("color is #rrggbb, for example #1d4ed8");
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
    const tidy = (l: ServiceLine): ServiceLine => {
      const out = { ...l };
      if (out.bands && !out.bands.length) delete out.bands;
      if (out.short_turns && !out.short_turns.length) delete out.short_turns;
      if (out.other_vehicles && !out.other_vehicles.length) delete out.other_vehicles;
      return out;
    };
    const points = (via: LonLat[] | undefined, level: Level): Pi[] =>
      (via ?? []).map((ll) => {
        const [x, y] = local(ll);
        return { x, y, level };
      });
    let made: number | string | null = null;
    let madeIds: number[] | undefined;
    let skipped: number[] = [];
    let joinMade: JoinMade | null = null;

    switch (ask.action) {
      case "add_station": {
        const view = e.build(doc, null);
        const [d, id] = addStation(doc, local(ask.lonlat), {
          level: ask.level ?? "street",
          sides: ask.side_platforms ?? 0,
          islands: ask.island_platforms ?? 1,
          platformLength: ask.platform_length_m ?? view.params.platform_length_m ?? 120,
          name: ask.name?.trim() || fallbackStationName(doc),
        });
        doc = update(d, "stations", id, (s) => setProps(s, pickKeys(ask, STATION_KEYS) as Partial<Station>));
        made = id;
        checkPlatforms(id);
        // On a drawn track: on its line, turned along it, and the track runs through it, as a station dropped on a
        // track in the editor (B059 / O53). Without this an agent's station stayed at 0° beside the track and took
        // a second save to turn (Syria, 23 Dec 2026). Only a point on the track itself, and not with a rotation_deg
        // across it: a station of another line beside the track or crossing it (an interchange, a parallel
        // corridor) stays its own (review of PR 941). Near a track but not on it, or where it cannot go on it (near
        // its end, in a switch), it is at least turned along the track, unless the agent gave rotation_deg.
        const hit = e.nearestTrack(ask.lonlat, STATION_NEAR_TRACK_M);
        if (hit && doc.tracks.some((t) => t.id === hit.track)) {
          const ev = editViewOf(view);
          const heading = trackHeadingDeg(ev, hit.track, hit.s, local);
          const along =
            ask.rotation_deg === undefined ||
            (heading !== null && lineAngleDeg(ask.rotation_deg, heading) <= ALONG_TRACK_DEG);
          let on = false;
          if (hit.distance <= STATION_ON_TRACK_M && along) {
            // The track gives the station its direction and curve: a radius asked for is the track's there.
            const plain = update(doc, "stations", id, (s) => {
              const out = { ...s };
              delete out.curve_radius_m;
              return out;
            });
            const r = stationOnTrack(plain, ev, id, hit.track, hit.s, local);
            if ("doc" in r) {
              doc = r.doc;
              madeIds = r.ids;
              on = true;
            }
          }
          if (!on && ask.rotation_deg === undefined && heading !== null)
            doc = update(doc, "stations", id, (s) => ({ ...s, rotation_deg: heading }));
        }
        break;
      }
      case "change_station": {
        station(ask.station);
        const at = ask.lonlat ? local(ask.lonlat) : null;
        doc = update(doc, "stations", ask.station, (s) => ({
          ...setProps(s, pickKeys(ask, STATION_KEYS) as Partial<Station>),
          ...(at ? { x: at[0], y: at[1] } : {}),
        }));
        made = ask.station;
        checkPlatforms(ask.station);
        break;
      }
      case "add_track": {
        const view = e.build(doc, null);
        const tracks = ask.tracks ?? 2;
        const level = ask.level ?? "street";
        const via = points(ask.via, level);
        const conns = view.connections;
        const connLocal = (a: Anchor): LocalConnection | null => {
          const c = conns.find((x) => sameAnchor(x.anchor, a));
          if (!c) return null;
          const b = (c.bearing_deg * Math.PI) / 180;
          return { p: local(c.lonlat), dir: [Math.sin(b), Math.cos(b)] };
        };
        const switchAnchor = (end: { switch: number; leg?: number }): Anchor => {
          if (!doc.switches.some((w) => w.id === end.switch))
            throw new Error(
              `the railway has no switch ${end.switch}; its switches are: ${doc.switches.map((w) => w.id).join(", ") || "none"}`,
            );
          return { type: "switch", switch: end.switch, leg: end.leg ?? 0 };
        };
        // A drawn track's free end, or one line of a double track's end (Homlo, 17 and 18 Dec 2026).
        const ends = freeTrackEnds(doc, view);
        const trackEndOf = (end: { track: number; end: "start" | "end"; line?: 0 | 1 }) => {
          const t = track(end.track);
          if (end.line !== undefined && t.tracks !== 2)
            throw new Error(`line: track ${end.track} is a single track, with no lines to choose from`);
          const te = ends.find((x) => x.track === end.track && x.end === end.end && x.line === end.line);
          if (!te)
            throw new Error(
              `the ${end.end} of track ${end.track} is not a free end: it is joined to a station or switch`,
            );
          if (end.line !== undefined && tracks !== 1)
            throw new Error("a track on one line of a double track's end is a single track: give tracks 1");
          return te;
        };
        const posOf = (end: TrackEndAsk): [number, number] => {
          if ("lonlat" in end) return local(end.lonlat);
          if ("track" in end) {
            const te = trackEndOf(end);
            return [te.x, te.y];
          }
          if ("switch" in end) {
            const c = connLocal(switchAnchor(end));
            if (!c) throw new Error(`switch ${end.switch} has no leg ${end.leg ?? 0} to join`);
            return c.p;
          }
          const s = station(end.station);
          return [s.x, s.y];
        };
        // The station tracks an agent named (numbered from 1, as the railway's findings number them), at the
        // station end facing where the track comes from.
        const chosenTracks = (
          s: { id: number; name: string },
          wanted: number[],
          toward: [number, number],
          not: Anchor | null,
        ): Anchor => {
          const want = [...wanted].sort((a, b) => a - b).map((n) => n - 1);
          if (want.length !== tracks)
            throw new Error(
              `a ${tracks === 2 ? "double" : "single"} track joins ${tracks === 2 ? "two adjacent station tracks" : "one station track"}; station_tracks names ${wanted.length}`,
            );
          const atStation = conns.filter(
            (c) => c.anchor.type === "station" && c.anchor.station === s.id && c.tracks === tracks,
          );
          const fit = atStation.filter(
            (c) =>
              c.anchor.type === "station" &&
              [...c.anchor.tracks].sort((a, b) => a - b).join(",") === want.join(",") &&
              !(not && sameAnchor(c.anchor, not)),
          );
          const options = [
            ...new Set(
              atStation.map((c) =>
                c.anchor.type === "station" ? c.anchor.tracks.map((k) => k + 1).join(" and ") : "",
              ),
            ),
          ];
          if (!fit.length)
            throw new Error(
              `station ${s.id} ${s.name} has no ${tracks === 2 ? "pair of adjacent station tracks" : "station track"} ${wanted.join(" and ")} to join; it has ${options.join("; ") || "none"} for a ${tracks === 2 ? "double" : "single"} track`,
            );
          const d = (c: (typeof fit)[number]) => {
            const [x, y] = local(c.lonlat);
            return Math.hypot(x - toward[0], y - toward[1]);
          };
          return fit.reduce((a, b) => (d(b) < d(a) ? b : a)).anchor;
        };
        /** The merge leg of a stub out of two station tracks, added to the drawing. */
        const stubAt = (
          s: { id: number; name: string },
          wanted: number[],
          toward: [number, number],
        ): Anchor => {
          const want = [...wanted].sort((a, b) => a - b).map((n) => n - 1);
          const pick = (k: number[]) =>
            conns
              .filter(
                (c) =>
                  c.anchor.type === "station" &&
                  c.anchor.station === s.id &&
                  [...c.anchor.tracks].sort((a, b) => a - b).join(",") === k.join(","),
              )
              .map((c) => ({
                c,
                d: Math.hypot(local(c.lonlat)[0] - toward[0], local(c.lonlat)[1] - toward[1]),
              }))
              .sort((a, b) => a.d - b.d)[0]?.c;
          const two = pick(want);
          if (!two || two.anchor.type !== "station")
            throw new Error(
              `station ${s.id} ${s.name} has no pair of adjacent station tracks ${wanted.join(" and ")} to join`,
            );
          const a = two.anchor;
          const at = (k: number) =>
            conns.find(
              (c) =>
                c.anchor.type === "station" &&
                c.anchor.station === a.station &&
                c.anchor.end === a.end &&
                c.anchor.tracks.length === 1 &&
                c.anchor.tracks[0] === k,
            );
          const [c0, c1] = [at(want[0]!), at(want[1]!)];
          const m = view.modes[two.mode]?.params ?? view.params;
          const element = m.default_turnout || view.params.default_turnout;
          const option = (view.modes[two.mode]?.turnouts ?? view.turnouts).find((o) => o.id === element);
          const stationE =
            c0 && c1
              ? Math.hypot(
                  local(c0.lonlat)[0] - local(c1.lonlat)[0],
                  local(c0.lonlat)[1] - local(c1.lonlat)[1],
                )
              : m.track_centre_m;
          const length = stubLengthM(
            stationE,
            m.track_centre_m,
            m.min_radius_m,
            mergeLengthM(option, m.track_centre_m),
          );
          const lc = connLocal(a);
          if (!lc || !element)
            throw new Error(`station ${s.id} ${s.name}: its station tracks could not be placed`);
          const [d, leg] = stationStub(
            doc,
            { anchor: a, ...lc },
            length,
            {
              level: two.level,
              power: ask.power ?? "auto",
              use: ask.use ?? "running",
              ...(two.mode !== doc.mode ? { mode: two.mode } : {}),
            },
            element,
          );
          doc = d;
          return leg;
        };
        const anchorAt = (end: TrackEndAsk, toward: [number, number], not: Anchor | null): Anchor => {
          if ("lonlat" in end) {
            const [x, y] = local(end.lonlat);
            return { type: "free", x, y, level };
          }
          if ("switch" in end) return switchAnchor(end);
          if ("track" in end) {
            const te = trackEndOf(end);
            return { type: "free", x: te.x, y: te.y, level: te.level };
          }
          const s = station(end.station);
          // A single track onto two station tracks: a short double track out of the station merges into it
          // (Homlo, 18 Dec 2026).
          if (end.station_tracks?.length === 2 && tracks === 1) return stubAt(s, end.station_tracks, toward);
          if (end.station_tracks) return chosenTracks(s, end.station_tracks, toward, not);
          const hits = conns
            .filter(
              (c) =>
                c.anchor.type === "station" &&
                c.anchor.station === end.station &&
                c.tracks === tracks &&
                !(not && sameAnchor(c.anchor, not)),
            )
            .map((c) => ({ c, px: 0, at: local(c.lonlat) }));
          const c = pickConnection(hits, conns, toward);
          if (!c)
            throw new Error(
              `station ${s.id} ${s.name} has no free connection for a ${tracks === 2 ? "double" : "single"} track; ` +
                "give it more platforms, or draw the track with the other number of tracks",
            );
          return c.anchor;
        };
        const fromPos = posOf(ask.from);
        const toPos = posOf(ask.to);
        const start = anchorAt(ask.from, via[0] ? [via[0].x, via[0].y] : toPos, null);
        const last = via[via.length - 1];
        const end = anchorAt(ask.to, last ? [last.x, last.y] : fromPos, start);
        let t: Track = {
          ...newTrack(doc, start, { tracks, level, power: ask.power ?? "auto", use: ask.use ?? "running" }),
          points: via,
          end,
        };
        t = withConstruction(setProps(t, pickKeys(ask, TRACK_KEYS) as Partial<Track>), ask.construction);
        const leadMin = Math.max(8, view.params.recommended_radius_m * 0.08);
        const rule: LeadRule = {
          min: leadMin,
          atTurnout: (a) => {
            const sv = a.type === "switch" ? view.switches.find((x) => x.id === a.switch) : undefined;
            return sv ? Math.max(8, sv.radius_m * 0.08) : null;
          },
        };
        const endC = end.type !== "free" ? connLocal(end) : null;
        const [d1, startC] = turnoutFacingBranch(doc, t, connLocal(start), endC?.p ?? null);
        t = autoLeads(t, startC, endC, null, rule);
        const [d2, id] = joinAtFreeEnds({ ...d1, tracks: [...d1.tracks, t] }, t.id, {
          anchorAt: (a) => connLocal(a)?.p ?? null,
          radiusM: view.params.recommended_radius_m,
        });
        // Onto an end with the other number of tracks: the two meet in a merge.
        doc = mergeAtFreeEnds(d2, id, (x) => mergeTurnout(view, x, d2));
        made = id;
        break;
      }
      case "change_track": {
        const old = track(ask.track);
        const corners = ask.corners?.map((c): Pi => {
          const [x, y] = local(c.lonlat);
          return {
            x,
            y,
            ...(c.radius_m !== undefined ? { radius_m: c.radius_m } : {}),
            ...(c.transition_m !== undefined ? { transition_m: c.transition_m } : {}),
            level: c.level ?? ask.level ?? old.level,
          };
        });
        // Join an end at a station to other station tracks of the same station end (numbered from 1).
        const rejoin = <A extends Anchor | null>(
          a: A,
          wanted: number[] | undefined,
          which: string,
        ): A | Anchor => {
          if (!wanted) return a;
          if (!a || a.type !== "station")
            throw new Error(`${which}_station_tracks: the track's ${which} is not at a station`);
          const want = [...wanted].sort((x, y) => x - y).map((n) => n - 1);
          const count = ask.tracks ?? old.tracks;
          if (want.length !== count)
            throw new Error(
              `a ${count === 2 ? "double" : "single"} track joins ${count === 2 ? "two adjacent station tracks" : "one station track"}; ${which}_station_tracks names ${wanted.length}`,
            );
          const conns = e
            .build(doc, null)
            .connections.filter(
              (c) => c.anchor.type === "station" && c.anchor.station === a.station && c.anchor.end === a.end,
            );
          const fit = conns.find(
            (c) =>
              c.anchor.type === "station" &&
              c.tracks === count &&
              [...c.anchor.tracks].sort((x, y) => x - y).join(",") === want.join(","),
          );
          if (!fit) {
            const options = conns
              .filter((c) => c.tracks === count && c.anchor.type === "station")
              .map((c) =>
                c.anchor.type === "station" ? c.anchor.tracks.map((k) => k + 1).join(" and ") : "",
              );
            throw new Error(
              `station ${a.station} has no ${count === 2 ? "pair of adjacent station tracks" : "station track"} ${wanted.join(" and ")} at this end; it has ${[...new Set(options)].join("; ") || "none"}`,
            );
          }
          return fit.anchor;
        };
        // A single track has nothing to merge: its merges go, the tracks from their legs ending where they were.
        if (ask.tracks === 1 && old.tracks === 2) doc = withoutMerges(doc, ask.track);
        const start = rejoin(old.start, ask.start_station_tracks, "start");
        const finish = rejoin(old.end, ask.end_station_tracks, "end");
        doc = update(doc, "tracks", ask.track, (t) => ({
          ...withConstruction(setProps(t, pickKeys(ask, TRACK_KEYS) as Partial<Track>), ask.construction),
          ...(ask.via ? { points: points(ask.via, ask.level ?? old.level) } : {}),
          ...(corners ? { points: corners } : {}),
          start,
          end: finish,
        }));
        made = ask.track;
        break;
      }
      case "remove": {
        const view = e.build(doc, null);
        const kind = kindOf(doc, ask.id, view.signals);
        if (!kind)
          throw new Error(`the railway has no station, track, switch, signal or changeover point ${ask.id}`);
        const at = (a: Anchor): [number, number] | null => {
          const c = view.connections.find((x) => sameAnchor(x.anchor, a));
          return c ? local(c.lonlat) : null;
        };
        doc = deleteElement(doc, ask.id, at, view.signals);
        break;
      }
      case "add_switch": {
        const view = e.build(doc, null);
        const hit = e.nearestTrack(ask.near, 30);
        notAbandoned(e, ask.near, hit, "near");
        if (!hit || !doc.tracks.some((t) => t.id === hit.track))
          throw new Error("no track within 30 m of near: give a point on a drawn track");
        const crossover = ask.kind === "crossover" || ask.kind === "scissors";
        if (!hit.straight && crossover)
          throw new Error("a crossover needs a straight stretch of double track");
        const trackMode = view.tracks.find((t) => t.id === hit.track)?.mode ?? doc.mode;
        const catalogue = view.modes[trackMode];
        const turnouts = catalogue?.turnouts ?? view.turnouts;
        const element = ask.element ?? catalogue?.params.default_turnout ?? view.params.default_turnout ?? "";
        if (ask.element && !turnouts.some((t) => t.id === ask.element))
          throw new Error(
            `no turnout "${ask.element}" for ${trackMode}; the catalogue has: ${turnouts.map((t) => t.id).join(", ")}`,
          );
        if (crossover) {
          if (hit.tracks !== 2) throw new Error("a crossover needs double track");
          const t = turnouts.find((x) => x.id === element);
          const len = t ? 2 * (t.length_a_m ?? 0) + hit.spacing * (t.crossing_ratio_n ?? 0) : 0;
          const g = view.tracks.find((x) => x.id === hit.track);
          const [from, to] = hit.straight_m ?? [-Infinity, Infinity];
          const lo = Math.max(g?.spread_m[0] ?? -Infinity, from);
          const hi = Math.min(g ? g.length_m - g.spread_m[1] : Infinity, to) - len;
          if (hi < lo)
            throw new Error(
              `the crossover needs ${Math.ceil(len)} m of straight parallel track; there are ${Math.max(0, Math.floor(hi + len - lo))} m here`,
            );
          const [d, id] = addSwitch(doc, {
            kind: ask.kind,
            track: hit.track,
            s: Math.min(Math.max(hit.s - len / 2, lo), hi),
            element,
            side: 1,
          });
          doc = d;
          made = id;
        } else {
          const kind = ask.kind === "double_junction" && hit.tracks !== 2 ? "turnout" : ask.kind;
          const [d, id] = addSwitch(doc, {
            kind,
            track: hit.track,
            s: hit.s,
            element,
            side: ask.side ?? (hit.side >= 0 ? 1 : -1),
          });
          doc = d;
          made = id;
        }
        if (ask.note) doc = update(doc, "switches", made, (w) => ({ ...w, note: ask.note }));
        break;
      }
      case "add_crossovers": {
        // A crossover between two separate tracks side by side, or a ladder across several, as the Crossover tool
        // makes them: a point on each track in order, the first crossover centred on the first point.
        if (ask.near.length < 2) throw new Error("near needs a point on each of at least two tracks");
        const view = e.build(doc, null);
        const hits = ask.near.map((p, i) => {
          const hit = e.nearestTrack(p, 30);
          notAbandoned(e, p, hit, `near[${i}]`);
          if (!hit || !doc.tracks.some((t) => t.id === hit.track))
            throw new Error(`no track within 30 m of near[${i}]: give a point on a drawn track`);
          if (hit.tracks !== 1)
            throw new Error(`near[${i}] is on a double track: use add_rail_switch with kind crossover there`);
          if (!hit.straight) throw new Error(`near[${i}] is on a curve: a crossover needs straight track`);
          return hit;
        });
        if (new Set(hits.map((h) => h.track)).size !== hits.length)
          throw new Error("near names a track more than once: give one point on each track, in order");
        const first = view.tracks.find((t) => t.id === hits[0]!.track);
        const trackMode = first?.mode ?? doc.mode;
        const catalogue = view.modes[trackMode];
        const turnouts = catalogue?.turnouts ?? view.turnouts;
        const element = ask.element ?? catalogue?.params.default_turnout ?? view.params.default_turnout ?? "";
        const turnout = turnouts.find((t) => t.id === element);
        if (!turnout?.length_a_m || !turnout.crossing_ratio_n)
          throw new Error(
            `no turnout "${element}" with its lengths for ${trackMode}; the catalogue has: ${turnouts.map((t) => t.id).join(", ")}`,
          );
        const a = turnout.length_a_m;
        const shape = {
          a,
          b: Math.max(0, (turnout.total_length_m ?? 2 * a) - a),
          n: turnout.crossing_ratio_n,
        };
        const within = (id: number, st: [number, number] | null | undefined): [number, number] => {
          const length = view.tracks.find((t) => t.id === id)?.length_m ?? Infinity;
          return [Math.max(0, st?.[0] ?? 0), Math.min(length, st?.[1] ?? length)];
        };
        const line = (id: number) => (view.tracks.find((t) => t.id === id)?.centre ?? []).map(local);
        let from = { s: hits[0]!.s, ladder: null as LadderStep | null };
        const links: number[] = [];
        for (let i = 1; i < hits.length; i++) {
          const ha = hits[i - 1]!;
          const hb = hits[i]!;
          const plan = crossoverBetween(
            line(ha.track),
            from.s,
            within(ha.track, ha.straight_m),
            line(hb.track),
            within(hb.track, hb.straight_m),
            shape,
            from.ladder,
          );
          if (!plan.ok)
            throw new Error(
              `crossover ${i} (near[${i - 1}] to near[${i}]): ` +
                (plan.why === "notParallel"
                  ? "the tracks are not parallel there (within 1°)"
                  : plan.why === "tooClose"
                    ? `the tracks are ${plan.spacing.toFixed(1)} m apart, too close for two turnouts of this kind`
                    : `it needs ${plan.need} m of straight parallel track; there are ${plan.have} m`),
            );
          const ta = doc.tracks.find((t) => t.id === ha.track)!;
          const [d, made] = addCrossoverBetween(doc, ta, hb.track, plan, element);
          doc = d;
          links.push(made.link);
          for (const id of [made.a, made.b])
            if (ask.note) doc = update(doc, "switches", id, (w) => ({ ...w, note: ask.note }));
          from = { s: plan.next.s, ladder: { from: plan.next.s, way: plan.next.way } };
        }
        made = links[0]!;
        madeIds = links;
        break;
      }
      case "change_switch": {
        const sw = doc.switches.find((w) => w.id === ask.switch);
        if (!sw) throw new Error(`the railway has no switch ${ask.switch}`);
        if (
          sw.kind === "merge" &&
          (ask.side !== undefined ||
            ask.direction !== undefined ||
            ask.flip !== undefined ||
            ask.along_m !== undefined)
        )
          throw new Error(
            "a merge sits at its double track's end, where its single track carries on: only its element and note change",
          );
        doc = update(doc, "switches", ask.switch, (w) => ({
          ...w,
          ...(ask.element !== undefined ? { element: ask.element } : {}),
          ...(ask.side !== undefined ? { side: ask.side } : {}),
          ...(ask.direction !== undefined ? { direction: ask.direction } : {}),
          ...(ask.flip !== undefined ? { flip: ask.flip } : {}),
          ...(ask.along_m !== undefined ? { s: Math.max(0, ask.along_m) } : {}),
          ...(ask.note !== undefined ? { note: ask.note } : {}),
        }));
        made = ask.switch;
        break;
      }
      case "add_signal": {
        e.build(doc, null);
        const at = e.signalAnchor(ask.near, 30);
        if (!at) throw new Error("no track within 30 m of near: give a point on a drawn track");
        const [d, id] = addSignal(doc, at, ask.facing ?? 1, ask.kind ?? "main");
        doc = updateSignal(d, id, (x) => ({
          ...x,
          ...(ask.name !== undefined ? { name: ask.name } : {}),
          ...(ask.speed_kmh !== undefined ? { speed_kmh: ask.speed_kmh } : {}),
        }));
        made = id;
        break;
      }
      case "change_signal": {
        const view = e.build(doc, null);
        const known =
          doc.signals?.some((x) => x.id === ask.signal) || view.signals.some((x) => x.id === ask.signal);
        if (!known) throw new Error(`the railway has no signal ${ask.signal}`);
        const at = ask.near ? e.signalAnchor(ask.near, 30) : null;
        if (ask.near && !at) throw new Error("no track within 30 m of near: give a point on a drawn track");
        doc = updateSignal(
          doc,
          ask.signal,
          (x) => ({
            ...x,
            ...(at ? { at } : {}),
            ...(ask.kind !== undefined ? { kind: ask.kind } : {}),
            ...(ask.facing !== undefined ? { facing: ask.facing } : {}),
            ...(ask.name !== undefined ? { name: ask.name } : {}),
            ...(ask.speed_kmh !== undefined ? { speed_kmh: ask.speed_kmh } : {}),
          }),
          view.signals,
        );
        made = ask.signal;
        break;
      }
      case "reset_signals":
        doc = resetSignals(doc);
        break;
      case "set_yard": {
        const yards = doc.yards ?? [];
        for (const id of ask.tracks ?? []) {
          const t = track(id);
          if (t.use !== "storage")
            throw new Error(
              `track ${id} is a running track; a yard holds storage tracks (change_rail_track use storage)`,
            );
        }
        const taken = new Set(ask.tracks ?? []);
        if (ask.yard !== undefined && !yards.some((y) => y.id === ask.yard))
          throw new Error(
            `the railway has no yard ${ask.yard}; its yards are: ${yards.map((y) => `${y.id} ${y.name}`).join(", ") || "none"}`,
          );
        const id = ask.yard ?? nextId(doc);
        if (ask.yard === undefined && !taken.size) throw new Error("a new yard needs its storage tracks");
        // A track is in one yard at a time, as in the track inspector.
        const others = yards
          .filter((y) => y.id !== id)
          .map((y) => (ask.tracks ? { ...y, tracks: y.tracks.filter((t) => !taken.has(t)) } : y));
        const old = yards.find((y) => y.id === id);
        const yard: Yard = {
          id,
          name: ask.name ?? old?.name ?? `Yard ${yards.length + 1}`,
          tracks: ask.tracks ? [...taken].sort((a, b) => a - b) : (old?.tracks ?? []),
          charging: ask.charging ?? old?.charging ?? false,
          cleaning: ask.cleaning ?? old?.cleaning ?? false,
        };
        doc = { ...doc, yards: [...others, yard].filter((y) => y.tracks.length > 0) };
        made = id;
        break;
      }
      case "remove_yard": {
        if (!doc.yards?.some((y) => y.id === ask.yard))
          throw new Error(`the railway has no yard ${ask.yard}`);
        const yards = doc.yards.filter((y) => y.id !== ask.yard);
        doc = { ...doc, yards };
        if (!yards.length) delete doc.yards;
        break;
      }
      case "set_slip": {
        const view = e.build(doc, null);
        const c = view.crossings.find((x) => x.id === ask.crossing && x.kind === "diamond");
        if (!c)
          throw new Error(
            `no diamond crossing "${ask.crossing}"; the diamonds are: ${
              view.crossings
                .filter((x) => x.kind === "diamond")
                .map((x) => x.id)
                .join(", ") || "none"
            }`,
          );
        if (ask.element && !view.slip_elements.some((x) => x.id === ask.element))
          throw new Error(
            `no slip "${ask.element}" in the catalogue; it has: ${view.slip_elements.map((x) => x.id).join(", ")}`,
          );
        const slips = (doc.slips ?? []).filter((x) => x.crossing !== ask.crossing);
        doc = {
          ...doc,
          slips: [
            ...slips,
            ...(ask.element
              ? [
                  {
                    crossing: ask.crossing,
                    element: ask.element,
                    ...(ask.side !== undefined ? { side: ask.side } : {}),
                  },
                ]
              : []),
          ],
        };
        break;
      }
      case "accept_finding":
        if (!ask.reason.trim()) throw new Error("say why the finding is accepted");
        doc = acceptFinding(doc, ask.finding, ask.reason.trim());
        break;
      case "withdraw_finding":
        doc = withdrawFinding(doc, ask.finding);
        break;
      case "accept_findings": {
        // Many findings in one save: one version instead of one for each (Syria, 23 Dec 2026: about 2,000 curves).
        if (!ask.findings.length) throw new Error("give at least one finding to accept");
        const tracks = new Set(doc.tracks.map((t) => t.id));
        const missing = [...new Set(ask.findings.map((f) => f.track).filter((t) => !tracks.has(t)))];
        if (missing.length)
          throw new Error(
            `the railway has no track ${missing.slice(0, 20).join(", ")}${missing.length > 20 ? ` (and ${missing.length - 20} more)` : ""}; nothing was accepted`,
          );
        doc = acceptFindings(
          doc,
          ask.findings.map((f) => {
            const reason = f.reason.trim();
            if (!reason) throw new Error("say why each finding is accepted: a reason is empty");
            return { kind: f.kind, track: f.track, x: f.x, y: f.y, reason };
          }),
        );
        break;
      }
      case "add_changeover": {
        const [x, y] = local(ask.near);
        const [d, id] = addChangeover(doc, x, y);
        doc = updateChangeover(d, id, (c) => changeoverProps(c, ask));
        made = id;
        break;
      }
      case "change_changeover": {
        const c = doc.changeovers?.find((o) => o.id === ask.changeover);
        if (!c)
          throw new Error(
            `the railway has no system changeover point ${ask.changeover}; its changeover points are: ${(doc.changeovers ?? []).map((o) => `${o.id}${o.name ? ` ${o.name}` : ""}`).join(", ") || "none"}`,
          );
        const at = ask.near ? local(ask.near) : null;
        doc = updateChangeover(doc, c.id, (o) => ({
          ...changeoverProps(o, ask),
          ...(at ? { x: at[0], y: at[1] } : {}),
        }));
        made = c.id;
        break;
      }
      case "add_line": {
        const view = e.build(doc, null);
        const [d, id] = addLine(doc, (view.params.platform_length_m ?? 120) - 5, {
          empty: true,
          vehiclesOff: vehiclesOffFrom(prefs),
          electrification: view.params.electrification,
          view,
        });
        const l = tidy(
          setProps(
            d.lines!.find((x) => x.id === id)!,
            pickKeys(ask, LINE_KEYS) as Partial<ServiceLine>,
          ),
        );
        checkLine(l);
        doc = updateLine(d, id, () => l);
        made = id;
        break;
      }
      case "change_line": {
        const old = line(ask.line);
        const l = tidy(setProps(old, pickKeys(ask, LINE_KEYS) as Partial<ServiceLine>));
        checkLine(l);
        doc = updateLine(doc, old.id, () => l);
        made = old.id;
        break;
      }
      case "remove_line":
        doc = removeLine(doc, line(ask.line).id);
        break;
      case "take_over": {
        const offer = linesOnOffer(e, doc, osm!.area, ask);
        let lines = offer;
        if (ask.lines?.length) {
          const by = new Map(offer.map((l) => [lineKey(l), l]));
          // Keys no longer on offer (taken over since they were listed) are left out and named in the answer.
          skipped = [...new Set(ask.lines.filter((k) => !by.has(k)))];
          if (skipped.length === new Set(ask.lines).size)
            throw new Error(
              `no line on offer has the key ${skipped.join(", ")}; list_existing_railways gives the keys of the lines the filters keep (lines already taken over are not offered)`,
            );
          lines = [...new Set(ask.lines)].flatMap((k) => (by.has(k) ? [by.get(k)!] : []));
        }
        if (!lines.length)
          throw new Error(
            "no existing railway of the project area is left to take over with these filters (taken-over lines are not offered again)",
          );
        const r = takeOver(
          doc,
          lines,
          ask.mode ?? null,
          new Date().toISOString().slice(0, 10),
          osm!.importId,
        );
        // Ends that meet become one track, and lines that end on another leave it by a turnout.
        const j = await joinEnds(r.doc, e, r.ids);
        doc = j.doc;
        made = j.ids[0] ?? null;
        madeIds = j.ids;
        joinMade = j.made;
        break;
      }
      case "join_ends": {
        for (const id of ask.tracks ?? []) track(id);
        const j = await joinEnds(doc, e, ask.tracks?.length ? ask.tracks : null);
        doc = j.doc;
        made = j.ids[0] ?? null;
        if (j.ids.length > 1) madeIds = j.ids;
        joinMade = j.made;
        break;
      }
    }
    doc = rememberIds(before, doc);
    const { view, terrain } = await buildIt(e, doc, heights);
    // Switches the change placed or moved pinned where they were built, and pinned ones at the chainage a
    // reshaped track gives them now, so the saved chainages match the build.
    doc = pinSwitches(doc, view);
    // A line's stops checked as the tool checks each stop picked: whether trains can get from one to the next.
    const changed = typeof made === "string" ? doc.lines?.find((l) => l.id === made) : undefined;
    const out = done(doc, view, terrain, made, changed ? unreachable(e, doc, changed) : []);
    return {
      ...out,
      ...(madeIds && madeIds.length > 1 ? { made_ids: madeIds } : {}),
      ...(skipped.length ? { skipped } : {}),
      ...(joinMade ? { joined: joinMade } : {}),
    };
  } finally {
    e.dispose();
  }
}

/** Purpose: the stops of a line trains cannot get to from the stop before, on the engine's last build. */
function unreachable(e: RailEngine, doc: Network, l: ServiceLine): { line: string; problem: string }[] {
  const name = (id: number) => doc.stations.find((s) => s.id === id)?.name ?? String(id);
  const out: { line: string; problem: string }[] = [];
  for (let i = 0; i + 1 < l.stations.length; i++) {
    const [a, b] = [l.stations[i]!, l.stations[i + 1]!];
    let r: ReturnType<RailEngine["reachable"]>;
    try {
      r = e.reachable(a, b);
    } catch (err) {
      // A track layout the operations model cannot use fails every pair the same way: the line's
      // problem, not a failed check (the Syria railway's check failed outright on it).
      const msg = (err as { msg?: EngineText["msg"] } | null)?.msg;
      const text = err instanceof Error ? err.message : String(err);
      out.push({ line: l.name, problem: engineTextNow({ text, msg }) });
      break;
    }
    if (!r.ok)
      out.push({
        line: l.name,
        problem: r.reason
          ? engineTextNow({ text: r.reason, msg: r.reason_msg })
          : `trains cannot get from ${name(a)} to ${name(b)}`,
      });
  }
  return out;
}

/** Purpose: where a track end asked by map position is; null for a station. */
function endLonLat(end: TrackEndAsk): LonLat | null {
  return "lonlat" in end ? end.lonlat : null;
}

/** What the railway tool offers to build with, and the parts of the drawing an agent names in its changes. */
export interface RailCatalogue {
  turnouts: {
    mode: string;
    id: string;
    label: string;
    radius_m: number | null;
    diverging_speed_kmh: number | null;
  }[];
  slip_elements: { id: string; label: string; element: string }[];
  trains: { id: string; name: string; mode: string; length_m: number; capacity: number }[];
  switches: { id: number; kind: string; element: string; track: number; along_m: number }[];
  signals: { id: number; kind: string; name: string; facing: number; lonlat: LonLat; generated: boolean }[];
  diamonds: { id: string; tracks: [number, number]; angle_deg: number; slip: string | null }[];
  yards: Yard[];
  /** Where street-level track crosses an OpenStreetMap street or path, as the railway tool finds them. */
  level_crossings: {
    id: string;
    track: number;
    street: string;
    class: string;
    protection: string;
    path: string | null;
    angle_deg: number;
    standard: boolean;
    special_measures: string[];
    lonlat: LonLat;
  }[];
}

/** Purpose: the catalogue and the named parts of a build, for an agent. */
function catalogueOf(doc: Network, view: RailView, vehiclesOff: ReadonlySet<string>): RailCatalogue {
  const modes = Object.entries(view.modes);
  return {
    turnouts: modes.flatMap(([mode, m]) =>
      (m?.turnouts ?? []).map((t) => ({
        mode,
        id: t.id,
        label: t.label,
        radius_m: t.radius_m,
        diverging_speed_kmh: t.diverging_speed_kmh,
      })),
    ),
    slip_elements: view.slip_elements.map((x) => ({ id: x.id, label: x.label, element: x.element })),
    trains: modes
      .flatMap(([mode]) => trainsFor(mode as RailMode))
      .filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i && !vehiclesOff.has(t.id))
      .map((t) => ({ id: t.id, name: t.name, mode: t.mode, length_m: t.length_m, capacity: t.capacity })),
    switches: view.switches.map((w) => ({
      id: w.id,
      kind: w.kind,
      element: w.element,
      track: w.track,
      along_m: round(w.s0, 1),
    })),
    signals: view.signals.map((x) => ({
      id: x.id,
      kind: x.kind,
      name: x.name,
      facing: x.facing,
      lonlat: x.lonlat,
      generated: x.auto,
    })),
    diamonds: view.crossings
      .filter((c) => c.kind === "diamond")
      .map((c) => ({
        id: c.id,
        tracks: c.tracks,
        angle_deg: round(c.angle_deg, 1),
        slip: doc.slips?.find((x) => x.crossing === c.id)?.element ?? null,
      })),
    yards: doc.yards ?? [],
    level_crossings: (view.level_crossings ?? []).map((x) => ({
      id: x.id,
      track: x.track,
      street: x.street,
      class: x.class,
      protection: x.protection,
      path: x.path,
      angle_deg: round(x.angle_deg, 1),
      standard: x.standard,
      special_measures: x.special_measures,
      lonlat: x.lonlat,
    })),
  };
}

/**
 * Purpose: the railway tool's checks of the saved railway, for an agent: the railway built with its terrain
 * heights, its findings, the service lines the timetables cannot run yet, and what the tool offers to build with
 * (turnouts, slips, trains) with the switches, signals, diamond crossings, yards and level crossings drawn.
 * Inputs: the railway, the project's preferences, the terrain heights, the most findings to list (the summary
 * counts them all), and the street tiles: with them the railway is built with the streets under it, as the
 * railway tool builds it, so its level crossings and their findings are there. Output: null without a railway.
 * Call with the rail engine loaded and the project's rail rules set.
 */
export async function railwayCheck(
  railway: Network | null,
  prefs: PreferencesDoc | null,
  heights: HeightsSource,
  max = MAX_FINDINGS,
  streetTile?: StreetTileFetcher,
): Promise<
  (Omit<RailEditDone, "doc" | "made"> & { streets: string | null; catalogue: RailCatalogue }) | null
> {
  if (!railway || railway.stations.length + railway.tracks.length === 0) return null;
  const e = naming(await loadRailEngine());
  try {
    const { view, terrain, streets } = await buildIt(e, railway, heights, streetTile);
    const reach = (railway.lines ?? []).flatMap((l) => unreachable(e, railway, l));
    const r = done(railway, view, terrain, null, reach, max);
    return {
      summary: r.summary,
      findings: r.findings,
      ...(r.truncated ? { truncated: true } : {}),
      line_problems: r.line_problems,
      terrain: r.terrain,
      streets,
      catalogue: catalogueOf(railway, view, vehiclesOffFrom(prefs)),
    };
  } finally {
    e.dispose();
  }
}

/**
 * Purpose: the railway with each switch pinned where it is built (`switchPins.ts`), for a railway saved whole or
 * patched by hand (an agent's edit_project_data), which the railway tools and the editor would otherwise leave
 * unpinned, so its switches drift when their tracks' curves change (Syria, 23 Dec 2026). Built as the railway
 * tool builds it. Output: the pinned railway, or null when every switch is pinned already (or there is none).
 */
export async function railwayPinned(
  railway: Network | null,
  heights: HeightsSource,
  streetTile?: StreetTileFetcher,
): Promise<Network | null> {
  if (!railway || !needsPins(railway)) return null;
  const e = naming(await loadRailEngine());
  try {
    const pinned = pinSwitches(railway, (await buildIt(e, railway, heights, streetTile)).view);
    return pinned === railway ? null : pinned;
  } finally {
    e.dispose();
  }
}

/** What publishing the railway's timetable gives. */
export interface RailPublishDone {
  /** The published trains to save as the project's `rail-timetable`; null when publishing failed. */
  timetable: unknown;
  /** Why publishing failed, or null. */
  error: string | null;
  /** Each line's trips, trains and running times on a weekday, with what the planner changed or could not run. */
  lines: {
    line: string;
    trips: number;
    trains: number;
    outbound_min: number | null;
    return_min: number | null;
    length_km: number | null;
    issues: string[];
    trips_not_run: { trip: string; reason: string }[];
  }[];
  /** The network check's findings (operation of the lines, capacity). */
  checks: { layer: number; severity: string; text: string; element: number | null }[];
  days: string[];
}

/**
 * Purpose: publish the railway's timetable as the railway tool's Publish does: build with every terrain height
 * (publishing stops when they do not load), run the network check, plan every day type that has lines with the
 * calendar's peaks and the project's running values, and keep the weekday's timetable with the paths the lines'
 * trains use. Output: what to save as `rail-timetable`, the line reports and the findings. Call with the rail
 * engine loaded and the project's rail rules set.
 */
export async function railwayPublishing(
  railway: Network | null,
  prefs: PreferencesDoc | null,
  heights: HeightsSource,
): Promise<RailPublishDone> {
  if (!railway?.tracks.length || !(railway.lines?.length ?? 0))
    throw new Error("the railway has no tracks or no service lines to publish");
  const cal = calendarFrom(prefs);
  const values = prefs?.values;
  const e = naming(await loadRailEngine());
  const out: RailPublishDone = { timetable: null, error: null, lines: [], checks: [], days: [] };
  try {
    e.build(railway, null);
    const { failed } = await loadAllTerrain(e, () => e.build(railway, null), heights);
    if (failed) return { ...out, error: tNow("rail.publishTerrainFailed", { reason: failed }) };
    const days = DAY_TYPES.filter((d) => dayEngineLines(railway, d, cal, values).length > 0);
    const first = days[0] ?? "weekday";
    const check = e.networkCheck ? e.networkCheck(dayEngineLines(railway, first, cal, values)) : [];
    const options = publishOptionsFrom(values);
    const byDay: DayPublications = {};
    for (const day of days.length ? days : (["weekday"] as const))
      byDay[day] = e.publishLines(dayEngineLines(railway, day, cal, values), day, options);
    const result =
      byDay.weekday ?? e.publishLines(dayEngineLines(railway, "weekday", cal, values), "weekday", options);
    const all = Object.values(byDay).flatMap((p) => p?.section_trains ?? []);
    const paths = publishedLinePaths(railway, all, e.topology());
    const lineName = (id: string) => railway.lines?.find((l) => l.id === id)?.name ?? id;
    return {
      timetable: { ...result.timetable, line_paths: paths },
      error: null,
      lines: result.lines.map((l) => ({
        line: lineName(l.id),
        trips: l.trips,
        trains: l.trains,
        outbound_min: l.outbound_s === null ? null : round(l.outbound_s / 60, 1),
        return_min: l.return_s === null ? null : round(l.return_s / 60, 1),
        length_km: l.length_km ?? null,
        issues: l.issues.map((text, i) => engineTextNow({ text, msg: l.issue_msgs?.[i] })),
        trips_not_run: l.unplaced.map((u) => ({
          trip: tripName(engineTextNow, u.trip, u.name, u.name_msg),
          reason: engineTextNow({ text: u.reason, msg: u.reason_msg }),
        })),
      })),
      checks: [...check, ...(result.checks ?? [])].map((f) => ({
        layer: f.layer,
        severity: f.severity,
        text: engineTextNow(f),
        element: f.ref_id,
      })),
      days: Object.keys(byDay),
    };
  } catch (err) {
    return { ...out, error: err instanceof Error ? err.message : String(err) };
  } finally {
    e.dispose();
  }
}
