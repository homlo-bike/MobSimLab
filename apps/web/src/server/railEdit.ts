/**
 * The railway tool's edits for agents (batch 5): stations, tracks and service lines changed the way the Create
 * tab's railway tool changes them, with its own document functions (`doc.ts`, `serviceLines.ts`, `trackEnds.ts`)
 * and its engine, which places a track's connections at a station end and works out its leads. Each edit builds
 * the railway with its terrain heights and gives the tool's findings, as its Checks list shows them.
 */
import { needsPins, pinSwitches } from "../features/railways/switchPins";
import { tNow } from "../i18n/i18n";
import { engineTextNow, type EngineText } from "../i18n/engine";
import { emptyNetwork, rememberIds, kindOf } from "../features/railways/doc";
import type { JoinMade } from "../features/railways/joinEnds";
import { loadRailEngine, loadRailEngineUnmapped } from "../features/railways/engine";
import { trainsFor } from "../features/railways/serviceLines";
import type { NightBand } from "../features/street-lines/serviceBands";
import type { HeightsSource } from "../features/railways/terrainTiles";
import { lineKey, takenTracks, takenWays } from "../features/railways/takeover";
import { publishedLinePaths } from "../features/railways/linePaths";
import { loadAllTerrain } from "../features/railways/terrainTiles";
import { tripName } from "../features/railways/timeDistance";
import type { StreetTileFetcher } from "../features/railways/streetsUnder";
import { type DayPublications, dayEngineLines, publishOptionsFrom } from "../features/timetables/railPublish";
import { calendarFrom, DAY_TYPES } from "../workspace/calendar";
import type {
  AcceptAt,
  Bed,
  ExistingTrack,
  Level,
  LonLat,
  Network,
  OsmChange,
  Power,
  RailEngine,
  RailMode,
  RailView,
  RailShortTurn,
  OtherVehicle,
  ServiceLine,
  SignalKind,
  StationEnd,
  StorageRole,
  Structure,
  StructureSpan,
  SwitchKind,
  TakeoverLine,
  TrackUse,
  TunnelMethod,
  Yard,
} from "../features/railways/types";
import { vehiclesOffFrom, type PreferencesDoc } from "../workspace/preferences";
import {
  buildIt,
  type Change,
  done,
  linesOnOffer,
  MAX_FINDINGS,
  naming,
  round,
  STREETS_BUDGET_MS,
} from "./rail-edit/common";
import { type ChangeCheck, changeCheck } from "./rail-edit/changeCheck";
import { addStationChange, changeStationChange } from "./rail-edit/stations";
import { addLineChange, changeLineChange, removeLineChange } from "./rail-edit/serviceLines";
import {
  addChangeoverChange,
  addCrossoversChange,
  addSignalChange,
  addSwitchChange,
  changeChangeoverChange,
  changeSignalChange,
  changeSwitchChange,
  resetSignalsChange,
  setSlipChange,
} from "./rail-edit/switchesSignals";
import {
  acceptFindingChange,
  acceptFindingsChange,
  addTrackChange,
  changeTrackChange,
  joinEndsChange,
  removeChange,
  removeYardChange,
  setYardChange,
  takeOverChange,
  withdrawFindingChange,
} from "./rail-edit/tracks";

export { MAX_FINDINGS, railFindings, STATION_NEAR_TRACK_M, STATION_ON_TRACK_M } from "./rail-edit/common";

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
      /** Drop the corner points within this many metres of the line through the rest (tidyPoints). */
      tidy_m?: number;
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
  | { action: "join_ends"; tracks?: number[] }
  | { action: "batch"; changes: RailBatchAsk[] };

/**
 * The changes a batch may hold: those that place or change one element (stations and their platforms, tracks,
 * switches and passing loops, signals and speed signs, accepted findings). Removing, taking over, joining ends
 * and service lines are left out: each has its own tool.
 */
export const BATCH_ACTIONS = [
  "add_station",
  "change_station",
  "add_track",
  "change_track",
  "add_switch",
  "add_crossovers",
  "change_switch",
  "add_signal",
  "change_signal",
  "accept_finding",
] as const;

/** One change of a batch. */
export type RailBatchAsk = Extract<RailEditAsk, { action: (typeof BATCH_ACTIONS)[number] }>;

/** Most changes one batch makes. */
export const MAX_BATCH = 50;

/**
 * How long a batch's changes may take, ms, before it stops: the build of the whole call is stopped at 5 minutes
 * (the API's BUILD_TIMEOUT_MS), and the final build with the terrain and the save need the rest. A batch that runs
 * out says how many changes fitted, so the agent sends smaller batches instead of the same one again.
 */
export const BATCH_BUDGET_MS = 150_000;

/** What one change of a batch made: the id of the element placed (null for a change of one), as its own tool says. */
export interface RailBatchMade {
  action: RailBatchAsk["action"];
  made: number | string | null;
  made_ids?: number[];
  tidied?: TidiedMade;
}

/** What a change's `tidy_m` did to its track. */
export interface TidiedMade {
  track: number;
  /** Corner points dropped. */
  dropped: number;
  /** Farthest the line moved from where it was drawn, m. */
  moved_m: number;
}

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
  /**
   * A tight curve counted in its track's grouped error (rail.alignment.radius_below_minimum_many): listed as
   * information, and a project's rule setting does not raise it again; it can still be accepted.
   */
  grouped?: true;
}

// check_railway's findings in pieces are paged by the API, from one build it keeps (SYR-B1).
export { type FindingsPage, pageFindings } from "@shared/railFindings";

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
  /** Why some street tiles did not load, so level crossings may be missing there; left out when they all did. */
  streets?: string | null;
  /** Every track a take-over made, or every track between the turnouts of a crossover ladder, when it made several. */
  made_ids?: number[];
  /** Keys a take-over was given that no line on offer has (taken over since they were listed): left out. */
  skipped?: number[];
  /** Track ends a take-over or a join joined: pairs of tracks made one track, and switches added. */
  joined?: JoinMade;
  /** Asked with `tidy_m`: how many corner points it dropped and how far the line moved at most. */
  tidied?: TidiedMade;
  /** A batch: what each of its changes made, in order. */
  items?: RailBatchMade[];
  /** Asked with `check`: what the change does to the railway's checks, compared with the railway before it. */
  check?: ChangeCheck;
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
  clock: () => number = Date.now,
  opts: { check?: boolean; streetTile?: StreetTileFetcher } = {},
): Promise<RailEditDone> {
  const began = clock();
  // Its builds draw no map: the change reads the view's lists and findings only (SYR-B10).
  const e = naming(await loadRailEngineUnmapped());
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
    if (ask.action === "batch") checkBatch(ask.changes);
    // A batch on a project without a railway starts it where its first change does.
    const lead: RailEditAsk = ask.action === "batch" ? ask.changes[0]! : ask;
    let doc: Network;
    if (!railway || (!railway.stations.length && !railway.tracks.length && !(railway.lines?.length ?? 0))) {
      const first =
        lead.action === "add_station"
          ? lead.lonlat
          : lead.action === "add_track"
            ? endLonLat(lead.from)
            : osm
              ? areaMiddle(osm.area)
              : null;
      if (!first) throw new Error("the project has no railway yet: add a station or a track first");
      doc =
        railway && railway.stations.length + railway.tracks.length === 0 && railway.origin
          ? {
              ...railway,
              ...(lead.action === "add_station" && lead.network_mode ? { mode: lead.network_mode } : {}),
            }
          : emptyNetwork(
              (lead.action === "add_station" && lead.network_mode) ||
                (ask.action === "take_over" && ask.mode) ||
                "metro",
              first,
            );
    } else doc = structuredClone(railway);
    // The switches pinned where they are now, before the change: a change to a track's curves (its mode, a
    // radius, a point) then leaves the switches on it where they were (switchPins.ts).
    // From the same build as the tool's findings (terrain heights, streets), as the editor builds it.
    // Accepting or withdrawing a finding moves nothing, so the build after the change pins the same switches: no
    // build before it (each build of a large railway takes seconds).
    const movesNothing =
      ask.action === "accept_finding" ||
      ask.action === "accept_findings" ||
      ask.action === "withdraw_finding";
    // A take-over pins the switches drawn before on the build it joins the new tracks' ends on (takeOverChange).
    const pinsItself = ask.action === "take_over";
    // Checked without saving: the railway's checks before the change, from the same build as the pins when there
    // is one (an empty railway has none).
    const hasRailway = !!railway && railway.stations.length + railway.tracks.length > 0;
    let viewBefore: RailView | null = null;
    let checkMs = 0;
    // Whether the final build may still wait for street tiles: there was no build before it that read them all.
    let streetsPending = !!opts.streetTile;
    const buildBefore = async () => {
      const built = await buildIt(e, doc, heights, opts.streetTile);
      streetsPending &&= !!(built.streets || built.terrain);
      return built.view;
    };
    if (!movesNothing && !pinsItself && needsPins(doc)) {
      viewBefore = await buildBefore();
      doc = pinSwitches(doc, viewBefore);
    } else if (hasRailway && (opts.check || (opts.streetTile && namesGeneratedSignal(doc, ask)))) {
      // A generated signal is named by its id, which depends on the streets (level crossings): build with them
      // first, so the change sees the signals check_railway listed.
      // The build for the check counts against the batch's time like any other (the worker's 5-minute limit
      // covers the whole call); a batch it stops says so.
      const from = clock();
      viewBefore = await buildBefore();
      checkMs = clock() - from;
    }
    if (!hasRailway) viewBefore = null;
    const before = railway;
    // The change the handlers in rail-edit/ read and set: the railway as changed so far, and what was made.
    const ch: Change = { e, prefs, osm, doc, made: null, madeIds: undefined, skipped: [], joinMade: null };

    let items: RailBatchMade[] | undefined;
    if (ask.action === "batch") {
      items = [];
      // The final build's wait for street tiles comes out of the batch's time, so the whole call still fits.
      const budget = BATCH_BUDGET_MS - (streetsPending ? STREETS_BUDGET_MS : 0);
      for (const [i, one] of ask.changes.entries()) {
        if (i > 0 && clock() - began > budget)
          throw new Error(
            `change ${i + 1} of ${ask.changes.length} (${one.action}): the batch stopped, because this railway is ` +
              `too large to make all its changes in one call (${i} took ${Math.round((clock() - began) / 1000)} s). ` +
              `Nothing was saved: send at most ${Math.max(1, i - 1)} changes per batch` +
              (checkMs
                ? ` (this dry run first built the railway as it is, which took ${Math.round(checkMs / 1000)} s, so ` +
                  "a save without dry_run fits more)"
                : ""),
          );
        // Switches an earlier change placed stay where they were when a later one reshapes their track, as
        // between two calls.
        if (i > 0 && needsPins(ch.doc)) ch.doc = pinSwitches(ch.doc, e.build(ch.doc, null));
        ch.made = null;
        ch.madeIds = undefined;
        ch.tidied = undefined;
        try {
          await applyChange(ch, one);
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err);
          throw new Error(
            `change ${i + 1} of ${ask.changes.length} (${one.action}): ${why}. Nothing was saved: fix or leave ` +
              "out that change and send the batch again",
            { cause: err },
          );
        }
        // Read again: the handler set them (the reset above narrows them for the compiler).
        const made = ch.made as number | string | null;
        const ids = ch.madeIds as number[] | undefined;
        const tidied = ch.tidied as TidiedMade | undefined;
        items.push({
          action: one.action,
          made,
          ...(ids && ids.length > 1 ? { made_ids: [...ids] } : {}),
          ...(tidied ? { tidied } : {}),
        });
      }
      ch.made = null;
      ch.madeIds = undefined;
      ch.tidied = undefined;
    } else await applyChange(ch, ask);
    const { made, madeIds, skipped, joinMade, tidied } = ch;
    doc = rememberIds(before, ch.doc);
    const { view, terrain, streets } = await buildIt(e, doc, heights, opts.streetTile);
    // Switches the change placed or moved pinned where they were built, and pinned ones at the chainage a
    // reshaped track gives them now, so the saved chainages match the build.
    doc = pinSwitches(doc, view);
    // A line's stops checked as the tool checks each stop picked: whether trains can get from one to the next.
    const changed = typeof made === "string" ? doc.lines?.find((l) => l.id === made) : undefined;
    const out = done(doc, view, terrain, made, changed ? unreachable(e, doc, changed) : []);
    return {
      ...out,
      ...(streets ? { streets } : {}),
      ...(madeIds && madeIds.length > 1 ? { made_ids: madeIds } : {}),
      ...(skipped.length ? { skipped } : {}),
      ...(joinMade ? { joined: joinMade } : {}),
      ...(tidied ? { tidied } : {}),
      ...(items ? { items } : {}),
      ...(opts.check ? { check: changeCheck(viewBefore, view) } : {}),
    };
  } finally {
    e.dispose();
  }
}

/** Whether a change names a signal the engine placed: one that is not in the document. */
function namesGeneratedSignal(doc: Network, ask: RailEditAsk): boolean {
  const asks = ask.action === "batch" ? ask.changes : [ask];
  return asks.some(
    (a) =>
      (a.action === "change_signal" && !doc.signals?.some((s) => s.id === a.signal)) ||
      (a.action === "remove" && !kindOf(doc, a.id)),
  );
}

/**
 * Purpose: refuse a batch the server should not start: empty, longer than {@link MAX_BATCH}, or holding a change a
 * batch does not take. Throws: a message for the agent naming the change.
 */
export function checkBatch(changes: readonly { action: string }[]): void {
  if (!changes.length) throw new Error("the batch has no changes");
  if (changes.length > MAX_BATCH)
    throw new Error(`a batch makes at most ${MAX_BATCH} changes; it has ${changes.length}: split it`);
  const ok = new Set<string>(BATCH_ACTIONS);
  changes.forEach((c, i) => {
    if (!ok.has(c.action))
      throw new Error(`change ${i + 1} (${c.action}) cannot be in a batch: use its own tool`);
  });
}

/** Purpose: make one change with its handler in rail-edit/, on the railway as changed so far. */
async function applyChange(ch: Change, ask: Exclude<RailEditAsk, { action: "batch" }>): Promise<void> {
  switch (ask.action) {
    case "add_station":
      addStationChange(ch, ask);
      break;
    case "change_station":
      changeStationChange(ch, ask);
      break;
    case "add_track":
      addTrackChange(ch, ask);
      break;
    case "change_track":
      changeTrackChange(ch, ask);
      break;
    case "remove":
      removeChange(ch, ask);
      break;
    case "add_switch":
      addSwitchChange(ch, ask);
      break;
    case "add_crossovers":
      addCrossoversChange(ch, ask);
      break;
    case "change_switch":
      changeSwitchChange(ch, ask);
      break;
    case "add_signal":
      addSignalChange(ch, ask);
      break;
    case "change_signal":
      changeSignalChange(ch, ask);
      break;
    case "reset_signals":
      resetSignalsChange(ch);
      break;
    case "set_yard":
      setYardChange(ch, ask);
      break;
    case "remove_yard":
      removeYardChange(ch, ask);
      break;
    case "set_slip":
      setSlipChange(ch, ask);
      break;
    case "accept_finding":
      acceptFindingChange(ch, ask);
      break;
    case "withdraw_finding":
      withdrawFindingChange(ch, ask);
      break;
    case "accept_findings":
      acceptFindingsChange(ch, ask);
      break;
    case "add_changeover":
      addChangeoverChange(ch, ask);
      break;
    case "change_changeover":
      changeChangeoverChange(ch, ask);
      break;
    case "add_line":
      addLineChange(ch, ask);
      break;
    case "change_line":
      changeLineChange(ch, ask);
      break;
    case "remove_line":
      removeLineChange(ch, ask);
      break;
    case "take_over":
      await takeOverChange(ch, ask);
      break;
    case "join_ends":
      await joinEndsChange(ch, ask);
      break;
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
  // Built without the map layers it never reads, as the railway writes are (SYR-B10): on the Syria railway
  // (v3379) a build took 7.5 s with them and 2.9 s without, and check_railway builds twice.
  const e = naming(await loadRailEngineUnmapped());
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
  const e = naming(await loadRailEngineUnmapped());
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
  // Publishing reads no map layer.
  const e = naming(await loadRailEngineUnmapped());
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
