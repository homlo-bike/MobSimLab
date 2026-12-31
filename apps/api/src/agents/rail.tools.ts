import { BadRequestException, ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService, RailwayChecked } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import { staleBaseText } from "./stale-base";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools that change a project's railway the way the Create tab's railway tool does (batch 5): stations,
 * tracks, removing elements and service lines, each built with the tool's engine and answered with its findings,
 * and the tool's checks of the saved railway. The bundle (`apps/web/src/server/railEdit.ts`, whose `railwayChange`
 * hands each kind of change to its handler in `apps/web/src/server/rail-edit/`: stations, tracks, switches and
 * signals, service lines) makes each change with the tool's own document functions.
 */

/** A railway change refused for the agent. */
export class RailToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");

/** The parts of check_railway's answer an agent may ask for (#O92: a large railway's answer ran to 650k characters). */
export const CHECK_PARTS = [
  "findings",
  "line_problems",
  "builds_with",
  "switches",
  "signals",
  "diamonds",
  "yards",
  "level_crossings",
] as const;
export type CheckPart = (typeof CHECK_PARTS)[number];
/** Most switches, signals, diamond crossings, yards or level crossings one check_railway answer gives of each. */
export const MAX_CHECK_PIECE = 500;
/** Most findings one check_railway answer gives. */
export const MAX_FINDINGS_PIECE = 1000;
/** Most findings accept_rail_findings takes in one call. */
export const MAX_ACCEPT = 5000;
/** Most changes apply_rail_changes makes in one call (apps/web/src/server/railEdit.ts `MAX_BATCH`). */
export const MAX_RAIL_CHANGES = 50;
/** The tools whose changes apply_rail_changes takes, with the change each makes in the bundle. */
export const BATCH_TOOLS = {
  add_rail_station: "add_station",
  change_rail_station: "change_station",
  add_rail_track: "add_track",
  change_rail_track: "change_track",
  add_rail_switch: "add_switch",
  add_rail_crossovers: "add_crossovers",
  change_rail_switch: "change_switch",
  add_rail_signal: "add_signal",
  change_rail_signal: "change_signal",
  accept_rail_finding: "accept_finding",
} as const;
type BatchTool = keyof typeof BATCH_TOOLS;
const TOOL_OF_ACTION: Record<string, string> = Object.fromEntries(
  Object.entries(BATCH_TOOLS).map(([tool, action]) => [action, tool]),
);
const DRAWN = ["switches", "signals", "diamonds", "yards", "level_crossings"] as const;

/**
 * Purpose: the parts of the railway's checks an agent asked for, with the drawn elements from position `from` on
 * (#O92). Inputs: the checks; the parts (default all), from (default 0) and count (default all).
 * Output: check_railway's answer: the summary, the parts, and, when a list is read in pieces, its totals and
 * next_from.
 */
export function railwayCheckPiece(
  r: RailwayChecked,
  a: { parts?: readonly CheckPart[]; from?: number; count?: number },
): Record<string, unknown> {
  const want = new Set<CheckPart>(a.parts ?? CHECK_PARTS);
  const from = a.from ?? 0;
  const cat = r.catalogue;
  const catalogue: Record<string, unknown> = {};
  if (want.has("builds_with"))
    for (const k of ["turnouts", "slip_elements", "trains"]) if (k in cat) catalogue[k] = cat[k];
  const totals: Record<string, number> = {};
  let more = false;
  for (const k of DRAWN) {
    if (!want.has(k)) continue;
    const all = Array.isArray(cat[k]) ? (cat[k] as unknown[]) : [];
    const end = a.count === undefined ? all.length : Math.min(all.length, from + a.count);
    catalogue[k] = all.slice(from, end);
    totals[k] = all.length;
    if (end < all.length) more = true;
  }
  const paged = a.from !== undefined || a.count !== undefined;
  return {
    railway: r.summary,
    ...(r.version !== undefined ? { railway_version: r.version } : {}),
    ...(want.has("findings")
      ? {
          findings: r.findings,
          ...(r.truncated ? { findings_truncated: true } : {}),
          ...(r.findings_page
            ? {
                findings_total: r.findings_page.total,
                findings_from: r.findings_page.from,
                ...(r.findings_page.next_from !== undefined
                  ? { findings_next_from: r.findings_page.next_from }
                  : {}),
              }
            : {}),
        }
      : {}),
    ...(want.has("line_problems") ? { line_problems: r.line_problems } : {}),
    ...(r.terrain ? { terrain: `checked without ground heights: ${r.terrain}` } : {}),
    ...(r.streets
      ? { streets: `checked without some streets, so level crossings may be missing: ${r.streets}` }
      : {}),
    ...(Object.keys(catalogue).length ? { catalogue } : {}),
    ...(paged && Object.keys(totals).length ? { totals, from } : {}),
    ...(more ? { next_from: from + a.count! } : {}),
  };
}
const lonlat = z
  .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
  .describe("[longitude, latitude]");
const baseVersion = z
  .number()
  .int()
  .min(1)
  .nullable()
  .describe(
    "the version of the railway that get_project or read_project_data gave; null when none was saved. When it " +
      "is your open proposal's version, its live_version (null: never saved) starts your proposal's railway again " +
      "from the project's own",
  );
const level = z
  .enum(["underground2", "underground", "cutting", "street", "elevated", "elevated2"])
  .describe("underground2 and elevated2 are the second level below or above");
const mode = z.enum([
  "tram",
  "light_rail",
  "metro",
  "commuter_rail",
  "regional_rail",
  "long_distance_rail",
  "high_speed_rail",
]);
const note = z
  .string()
  .max(2000)
  .describe("your notes on this element (reasoning, sources); not used in calculations");
const elementId = z.number().int().min(1);
const scenarioId = z.string().min(1).max(64);
/** The stage an agent works in (ADR-0051 scenarios, taken in the project's order as stages). */
const stage = scenarioId
  .optional()
  .describe(
    "work in this project scenario (stage), from list_project_scenarios: the tool sees what it shows and the " +
      "findings are its. What you add belongs to it and every scenario after it in the project's order; what " +
      "you remove leaves it and the later ones; a change applies from it on: an object that also belongs to " +
      "earlier scenarios keeps its old form there, and a new version with a new id (versions in the answer) " +
      "takes the change, with the objects that hang on it. Without scenario the tool works on every scenario's " +
      "objects together and a change applies to the object in all its scenarios",
  );
/** The scenarios an object added or changed belongs to. */
const members = z
  .array(scenarioId)
  .min(1)
  .max(50)
  .optional()
  .describe(
    "put the object added or changed in exactly these project scenarios (ids from list_project_scenarios); " +
      "with scenario, only that one and those after it. Without it, new objects belong to scenario and every " +
      "later one, or to the base scenario when scenario is not given either",
  );
/** The scenarios the objects a join or a take-over makes belong to. */
const madeMembers = members.describe(
  "put the tracks and switches this makes in exactly these project scenarios (ids from list_project_scenarios); " +
    "with scenario, only that one and those after it",
);

/** One end of a station: parallel (taper false or absent) or tapered. */
const stationEnd = z.strictObject({
  taper: z.boolean().optional(),
  taper_length_m: z
    .number()
    .min(0)
    .max(500)
    .nullable()
    .optional()
    .describe(
      "how far past the platform end the tracks are back at the normal spacing, m; null or absent: automatic " +
        "(curves at the mode's recommended radius). Shorter than the mode's tightest curves allow, the taper reaches into the platform",
    ),
});

const stationFields = {
  name: z.string().trim().min(1).max(120).optional(),
  rotation_deg: z
    .number()
    .min(-360)
    .max(360)
    .optional()
    .describe(
      "direction of the platforms, degrees counter-clockwise from east (not a compass bearing): 0 runs east–west, 90 north–south",
    ),
  level: level.optional(),
  side_platforms: z.number().int().min(0).max(4).optional(),
  island_platforms: z.number().int().min(0).max(10).optional(),
  platform_length_m: z.number().min(10).max(800).optional(),
  curve_radius_m: z
    .number()
    .finite()
    .refine((r) => Math.abs(r) >= 10, "a curve radius is at least 10 m")
    .nullable()
    .optional()
    .describe(
      "the station's one constant curve, m: positive turns left looking along rotation_deg, negative right; null: " +
        "straight. Never tighter than the mode allows; platforms tighter than the mode's platform minimum are warned",
    ),
  ends: z
    .tuple([stationEnd, stationEnd])
    .optional()
    .describe(
      "the ends behind and ahead of rotation_deg. A tapered end brings the tracks round an island platform together " +
        "to the normal track spacing, so a double track joins without spreading; the narrowed platform tip is not " +
        "for boarding. Only stations with an island platform can taper",
    ),
  mode: mode.nullable().optional().describe("the station's railway system; null: the network's"),
  features: z
    .array(
      z.enum([
        "step_free",
        "ramp",
        "elevator",
        "escalator",
        "tactile_paving",
        "toilets",
        "bike_parking",
        "central_station",
        "bus_station",
        "airport",
        "seaport",
        "park_and_ride",
        "hospital",
        "university",
        "stadium",
      ]),
    )
    .max(20)
    .optional(),
  existing: z.boolean().optional().describe("re-uses an existing station structure (costed as refurbished)"),
  note: note.optional(),
};

const trackFields = {
  name: z.string().trim().max(120).optional(),
  tracks: z
    .union([z.literal(1), z.literal(2)])
    .optional()
    .describe("single or double track; default 2"),
  level: level.optional().describe("default street"),
  power: z.enum(["auto", "overhead", "third_rail", "none"]).optional(),
  use: z.enum(["running", "storage"]).optional(),
  bed: z.enum(["auto", "ballast", "embedded"]).optional(),
  tunnel: z.enum(["auto", "cut_and_cover", "tbm"]).optional(),
  structure: z
    .enum(["auto", "elevated", "viaduct", "bridge"])
    .optional()
    .describe(
      "what carries the track's elevated stretches, for the cost: it applies to the WHOLE track, all its " +
        "stretches off the ground; a bridge, viaduct or tunnel on part of the track goes in structures instead",
    ),
  existing: z.boolean().optional().describe("re-uses an existing tunnel, bridge or viaduct"),
  land: z.boolean().optional().describe("runs outside public roads and needs land bought"),
  mode: mode.nullable().optional(),
  note: note.optional(),
  radius_start_m: z
    .number()
    .min(10)
    .max(20000)
    .nullable()
    .optional()
    .describe("curve radius of the lead out of the start; null: the design's"),
  radius_end_m: z.number().min(10).max(20000).nullable().optional().describe("the same at the end"),
  lead_start_m: z.number().min(0).max(2000).optional().describe("straight length out of the start station"),
  lead_end_m: z.number().min(0).max(2000).optional().describe("straight length into the end station"),
  directions: z
    .array(z.enum(["forward", "back", "both"]))
    .max(2)
    .optional()
    .describe("per track (first: right track), the direction trains run; both: either way"),
  storage_role: z
    .enum(["layover", "overnight", "both"])
    .nullable()
    .optional()
    .describe("storage tracks: what trains stand there for; null: inferred"),
  renews_existing: z
    .boolean()
    .optional()
    .describe("renews an existing railway on the same alignment (no warning that it lies on top of it)"),
  construction: z
    .enum(["new", "keep", "renew", "upgrade", "abandoned"])
    .optional()
    .describe(
      "new construction, or an existing railway the project keeps as it is, renews, upgrades or leaves abandoned; abandoned track is drawn only: no trains run on it, it is not checked or costed, and the switches and signals on it go with it",
    ),
  single: z
    .array(z.tuple([z.number().min(0), z.number().min(0)]))
    .max(50)
    .optional()
    .describe("double track: stretches built as one track, [from, to] m along the track"),
  structures: z
    .array(
      z.object({
        from_m: z.number().min(0).describe("where it begins, m along the track"),
        to_m: z.number().min(0).describe("where it ends, m along the track"),
        kind: z.enum(["bridge", "viaduct", "tunnel"]),
        rail_m: z
          .number()
          .nullable()
          .optional()
          .describe("rail top on it, m above sea level; absent: a straight grade between its ends"),
      }),
    )
    .max(50)
    .optional()
    .describe(
      "bridges, viaducts and tunnels on stretches of the track (from_m to to_m): the rail top there is the " +
        "structure's, for the gradients and the cost; replaces them all. Use this, not structure, for a bridge " +
        "on part of the track",
    ),
};
const via = z
  .array(lonlat)
  .max(500)
  .describe("corner points the track bends at, in order; curves are fitted at each with the design's radius");
const stationTracks = z.array(z.number().int().min(1).max(20)).min(1).max(2);
const trackEnd = z
  .union([
    z.strictObject({
      station: elementId,
      station_tracks: stationTracks
        .optional()
        .describe(
          "the station tracks to join, numbered from 1 as the railway's findings number them: one for a single track, two adjacent ones for a double track; default: those a train runs straight through on",
        ),
    }),
    z.strictObject({ lonlat }),
    z.strictObject({
      switch: elementId,
      leg: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("which free leg of the switch; default the first free one"),
    }),
    z.strictObject({
      track: elementId,
      end: z.enum(["start", "end"]),
      line: z
        .union([z.literal(0), z.literal(1)])
        .optional()
        .describe(
          "a double track's end only: carry on one of its two lines alone (0 left, 1 right, looking along it), as a single track; the other line ends at a buffer stop",
        ),
    }),
  ])
  .describe(
    'one of {"station": id, "station_tracks": [n]} (the track joins the station end that faces it), {"switch": id, "leg": n} (a ' +
      'switch\'s free leg: a branch), {"track": id, "end": "start"|"end"} (a drawn track\'s free end: the new track ' +
      "joins it; a single track to a double track's end, or a double track to a single track's end, meets it in a " +
      'merge on the double track\'s centre line; with "line" a single track carries on one line of a double track) or ' +
      '{"lonlat": [longitude, latitude]} (a map point: a free track end, as for a storage siding). A single track with ' +
      "two station_tracks leaves the station on a short double track that merges into it.",
  );

const corners = z
  .array(
    z.strictObject({
      lonlat,
      radius_m: z
        .number()
        .min(10)
        .max(20000)
        .nullable()
        .optional()
        .describe("this curve's radius; null: the design's"),
      transition_m: z
        .number()
        .min(0)
        .max(1000)
        .nullable()
        .optional()
        .describe("transition curve length on each side; null: the design's"),
      level: level.nullable().optional().describe("the level the track is at this corner; null: the track's"),
    }),
  )
  .max(500)
  .describe(
    "corner points with their own curve and level, in order; replaces all the corner points (like via)",
  );
const findingAt = z
  .strictObject({
    kind: z.enum(["curve", "gradient", "station_tracks", "switch"]),
    track: elementId,
    x: z.number(),
    y: z.number(),
  })
  .describe("a finding's accept field, from the findings of check_railway or a railway tool, as it is");
const facing = z
  .union([z.literal(1), z.literal(-1)])
  .describe("1: for trains running along the track's drawn direction; -1: against it");
const signalKind = z.enum(["main", "block", "shunting", "distant", "speed", "speed_warning"]);

/** The fields of each change that both its own tool and apply_rail_changes take (not the project, version or scenario). */
const addStationArgs = {
  lonlat,
  network_mode: mode.optional().describe("the railway's mode, for the first station of a project"),
  ...stationFields,
};
const changeStationArgs = {
  station: elementId.describe("the station's id (read_project_data railway, or a tool's made)"),
  lonlat: lonlat.optional(),
  ...stationFields,
};
const addTrackArgs = { from: trackEnd, to: trackEnd, via: via.optional(), ...trackFields };
const changeTrackArgs = {
  track: elementId.describe("the track's id"),
  via: via.optional(),
  corners: corners.optional(),
  start_station_tracks: stationTracks
    .optional()
    .describe(
      "where the track starts at a station: join these station tracks of the same station end instead, numbered from 1 (one for a single track, two adjacent ones for a double track)",
    ),
  end_station_tracks: stationTracks.optional().describe("the same where the track ends at a station"),
  tidy_m: z
    .number()
    .min(1)
    .max(50)
    .optional()
    .describe(
      "tidy the track's corner points (after via or corners): drop those that lie within this many metres (20 is a good start) of the line through the points kept, so curves fitted round the rest have room; the ends, corners with their own radius or transition and level changes stay",
    ),
  ...trackFields,
};
const addSwitchArgs = {
  kind: z.enum(["turnout", "double_junction", "crossover", "scissors"]),
  near: lonlat.describe("a point on the track, [longitude, latitude]"),
  element: z.string().max(100).optional().describe("turnout id from check_railway's catalogue"),
  side: z
    .union([z.literal(1), z.literal(-1)])
    .optional()
    .describe("1: diverging to the left of the track's drawn direction; -1: to the right"),
  note: note.optional(),
};
const addCrossoversArgs = {
  near: z.array(lonlat).min(2).max(12).describe("a point on each track, in order, [longitude, latitude]"),
  element: z.string().max(100).optional().describe("turnout id from check_railway's catalogue"),
  note: note.optional(),
};
const changeSwitchArgs = {
  switch: elementId.describe("the switch's id (check_railway's catalogue lists them)"),
  element: z.string().max(100).optional(),
  side: z.union([z.literal(1), z.literal(-1)]).optional(),
  direction: z
    .union([z.literal(1), z.literal(-1)])
    .optional()
    .describe("1: the diverging leg points along the track's drawn direction; -1: against it"),
  flip: z.boolean().optional().describe("crossovers: mirror the crossing direction"),
  along_m: z.number().min(0).max(1_000_000).optional().describe("place along its track, m from its start"),
  note: note.optional(),
};
const addSignalArgs = {
  near: lonlat.describe("a point by the track, [longitude, latitude]"),
  kind: signalKind.optional().describe("default main"),
  facing: facing.optional(),
  name: z.string().trim().max(60).optional(),
  speed_kmh: z.number().min(5).max(400).nullable().optional().describe("speed signals: the speed they show"),
};
const changeSignalArgs = {
  signal: elementId.describe("the signal's id (check_railway's catalogue lists them)"),
  near: lonlat.optional(),
  kind: signalKind.optional(),
  facing: facing.optional(),
  name: z.string().trim().max(60).optional(),
  speed_kmh: z.number().min(5).max(400).nullable().optional(),
};
const acceptFindingArgs = {
  finding: findingAt,
  reason: z.string().trim().min(1).max(500).describe("why it is acceptable"),
};

const lineFields = {
  name: z.string().trim().min(1).max(120).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  stations: z
    .array(elementId)
    .max(500)
    .optional()
    .describe("station ids, first terminal to last; trains run back in reverse"),
  vehicle: z
    .string()
    .max(100)
    .optional()
    .describe("catalogue train id; default: the train that suits the platforms"),
  units: z.number().int().min(1).max(8).optional().describe("units coupled per train"),
  other_vehicles: z
    .array(
      z.object({
        vehicle: z.string().max(100).describe("catalogue train id"),
        units: z.number().int().min(1).max(8).describe("units coupled per train"),
        trains: z.number().int().min(1).max(500).describe("trains of this type the line runs"),
      }),
    )
    .max(3)
    .optional()
    .describe(
      "a mixed fleet: other train types the line runs besides vehicle, each with its number of trains (vehicle runs the rest of the trains the timetable needs); every trip is timed on the slowest type, each train keeps one type all day and runs with its own figures; [] makes the line one type again",
    ),
  first_min: z.number().int().min(0).max(1439).optional().describe("first departure, minutes after midnight"),
  last_min: z
    .number()
    .int()
    .min(0)
    .max(2879)
    .optional()
    .describe("last departure, minutes after midnight (past 24:00 is over 1440)"),
  peak_headway_min: z.number().min(1).max(240).optional(),
  offpeak_headway_min: z.number().min(1).max(480).optional(),
  dwell_s: z
    .number()
    .min(0)
    .max(1800)
    .nullable()
    .optional()
    .describe("dwell at intermediate stops; null: the mode's"),
  turnback_min: z
    .number()
    .min(0)
    .max(240)
    .nullable()
    .optional()
    .describe("shortest turnaround at the ends; null: the project's"),
  reverse_at: z.array(elementId).max(50).optional().describe("stations where trains reverse"),
  recovery_share: z
    .number()
    .min(0)
    .max(1)
    .nullable()
    .optional()
    .describe("recovery margin, 0.07 = 7 %; null: the project's"),
  bands: z
    .array(
      z.object({
        from_min: z.number().int().min(0).max(1439).describe("start, minutes after midnight"),
        to_min: z
          .number()
          .int()
          .min(0)
          .max(1439)
          .describe("end, minutes after midnight; at or before the start ends the next morning"),
        headway_min: z.number().min(1).max(480).describe("minutes between departures in the band"),
      }),
    )
    .max(8)
    .optional()
    .describe(
      "service bands (evening, night, ...): between each band's hours the line runs every headway_min instead of its day service (weekdays, and other days without their own); where two overlap the later one runs; [] removes them",
    ),
  short_turns: z
    .array(
      z.object({
        at: elementId.describe(
          "station the trips turn back at: one of the line's stations after the first terminal and before the last one and the first reversal",
        ),
        every: z
          .union([z.literal(2), z.literal(3), z.literal(4)])
          .optional()
          .describe("every 2nd, 3rd or 4th departure from the first terminal turns there"),
        share: z
          .number()
          .gt(0)
          .max(1)
          .optional()
          .describe(
            "instead of every: this share of the departures (0.3 for 30 %) turns there, spread evenly",
          ),
        window_from_min: z
          .number()
          .int()
          .min(0)
          .max(2879)
          .optional()
          .describe(
            "with window_to_min instead of every: extra trips half a headway after each departure in this window",
          ),
        window_to_min: z.number().int().min(1).max(2880).optional(),
      }),
    )
    .max(8)
    .optional()
    .describe(
      "trips from the first terminal that turn back at a station before the last one and go back the way they came, on a track trains can turn on; [] removes them",
    ),
};

/** A station as the railway document keeps it (the web app's `Station`, x and y in m from the origin). */
const docStation = z.strictObject({
  id: elementId,
  name: z.string().max(120),
  x: z.number().finite(),
  y: z.number().finite(),
  rotation_deg: z.number().min(-360).max(360).optional(),
  level,
  side_platforms: z.number().int().min(0).max(4),
  island_platforms: z.number().int().min(0).max(10),
  platform_length_m: z.number().min(10).max(800),
  curve_radius_m: stationFields.curve_radius_m,
  ends: stationFields.ends,
  mode: stationFields.mode,
  features: stationFields.features,
  existing: z.boolean().optional(),
  separate: z.boolean().optional(),
  note: note.optional(),
  scenarios: z.array(scenarioId).max(50).optional(),
});
const STATION_KEYS = Object.keys(docStation.shape);
const xy = z.looseObject({ x: z.number().finite(), y: z.number().finite() });

/**
 * The fields of a track, a switch and the railway itself as the document keeps them (the web app's `Track`,
 * `Switch` and `Network` in features/railways/types.ts, with `scenarios`, the project scenarios an object belongs
 * to). A raw edit that adds any other field is refused: the editor and the rail engine would drop it, so the save
 * would change nothing (SYR-B5: construction "keep" patched onto tracks, whose field is existing_track).
 */
const TRACK_KEYS = [
  "id",
  "name",
  "start",
  "end",
  "points",
  "tracks",
  "level",
  "power",
  "use",
  "bed",
  "tunnel",
  "structure",
  "existing",
  "land",
  "lead_start_m",
  "lead_end_m",
  "radius_start_m",
  "radius_end_m",
  "station_curve_start_m",
  "station_curve_end_m",
  "directions",
  "mode",
  "storage_role",
  "renews_existing",
  "osm_ways",
  "osm_source",
  "existing_track",
  "single",
  "structures",
  "design_profile",
  "note",
  "scenarios",
];
const SWITCH_KEYS = [
  "id",
  "kind",
  "track",
  "s",
  "element",
  "side",
  "direction",
  "flip",
  "osm_three_way",
  "note",
  "pin",
  "scenarios",
];
const RAILWAY_KEYS = [
  "origin",
  "mode",
  "params",
  "train_length_m",
  "station_train_m",
  "stations",
  "tracks",
  "switches",
  "signals",
  "signals_removed",
  "slips",
  "yards",
  "lines",
  "accepted",
  "changeovers",
  "last_id",
];
/** What the railway tools call a track field that the document keeps under another name. */
const TRACK_FIELD_NAMES: Record<string, string> = {
  construction:
    'existing_track ("keep", "renew", "upgrade" or "abandoned"; leave it out for new construction)',
  via: "points ({x, y} m from the railway's origin)",
  corners: "points (radius_m and level on each point)",
};
/** The values a track's fields with a fixed set of values may take (the rail engine reads no other). */
const docTrackValues = z.looseObject({
  tracks: z.union([z.literal(1), z.literal(2)]).optional(),
  level: level.optional(),
  power: z.enum(["auto", "overhead", "third_rail", "none"]).optional(),
  use: z.enum(["running", "storage"]).optional(),
  bed: z.enum(["auto", "ballast", "embedded"]).optional(),
  tunnel: z.enum(["auto", "cut_and_cover", "tbm"]).optional(),
  structure: z.enum(["auto", "elevated", "viaduct", "bridge"]).optional(),
  existing_track: z.enum(["keep", "renew", "upgrade", "abandoned"]).optional(),
  storage_role: z.enum(["layover", "overnight", "both"]).nullable().optional(),
  mode: mode.nullable().optional(),
  existing: z.boolean().optional(),
  land: z.boolean().optional(),
  renews_existing: z.boolean().optional(),
});

/**
 * Purpose: the fields of `now` that its kind of object does not have and that `was` (the same object before the
 * change, if any) did not have either, so a railway saved with an odd field before can still be changed.
 */
function newUnknownKeys(now: Record<string, unknown>, was: unknown, known: readonly string[]): string[] {
  const old = was && typeof was === "object" ? (was as Record<string, unknown>) : {};
  return Object.keys(now).filter((k) => !known.includes(k) && !Object.hasOwn(old, k));
}

/** Purpose: the refusal of fields an object does not have, with the right name for those the tools name otherwise. */
function unknownFieldsText(
  what: string,
  extra: string[],
  known: readonly string[],
  names = {} as Record<string, string>,
): string {
  const hints = extra.filter((k) => names[k]).map((k) => `for ${k} use ${names[k]}`);
  return (
    `${what} has fields the format does not have: ${extra.join(", ")}` +
    (hints.length ? ` (${hints.join("; ")})` : "") +
    `; it has ${known.join(", ")}, and the editor and the rail engine ignore any other, so it would change nothing`
  );
}

/**
 * Purpose: the checks of a railway an agent writes whole or patches (edit_project_data), for the stations and
 * tracks it adds or changes, so that a raw edit does not save what the railway tool's own tools would refuse or
 * the rail engine cannot read: stations with fields the station format does not have, or without their position
 * or platforms; track points and free ends without x and y; track ends at stations that are not there.
 * Inputs: the railway the change starts from (null: never saved) and the new one (its outline already checked).
 * Output: what refuses the change (empty: none), and warnings to give with the saved answer.
 */
export function railwayDocProblems(
  before: unknown,
  next: unknown,
): { refused: string[]; warnings: string[] } {
  const list = (doc: unknown, key: string): Record<string, unknown>[] => {
    const v = doc && typeof doc === "object" ? (doc as Record<string, unknown>)[key] : undefined;
    return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
  };
  const was = (key: string) => new Map(list(before, key).map((o) => [o.id, JSON.stringify(o)]));
  const changed = (key: string) => {
    const old = was(key);
    return list(next, key).filter((o) => old.get(o.id) !== JSON.stringify(o));
  };
  const byId = (key: string) => new Map(list(before, key).map((o) => [o.id, o]));
  const name = (what: string, o: Record<string, unknown>) =>
    `${what} ${String(o.id)}${typeof o.name === "string" && o.name ? ` "${o.name}"` : ""}`;
  const refused: string[] = [];
  const warnings: string[] = [];
  const stations = new Set(list(next, "stations").map((o) => o.id));
  const oldStations = was("stations");
  for (const st of changed("stations")) {
    const extra = Object.keys(st).filter((k) => !STATION_KEYS.includes(k));
    if (extra.length)
      refused.push(
        `${name("station", st)} has fields the station format does not have: ${extra.join(", ")} (a station ` +
          `has ${STATION_KEYS.join(", ")}; put other facts in note)`,
      );
    const got = docStation.safeParse(
      Object.fromEntries(Object.entries(st).filter(([k]) => STATION_KEYS.includes(k))),
    );
    if (!got.success)
      refused.push(
        `${name("station", st)}: ` +
          got.error.issues
            .slice(0, 5)
            .map((i) => `${i.path.join(".") || "(station)"}: ${i.message}`)
            .join("; "),
      );
  }
  const top = next && typeof next === "object" ? (next as Record<string, unknown>) : {};
  const topExtra = newUnknownKeys(top, before, RAILWAY_KEYS);
  if (topExtra.length) refused.push(unknownFieldsText("the railway", topExtra, RAILWAY_KEYS));
  const tracks = list(next, "tracks");
  const oldTracks = byId("tracks");
  for (const t of changed("tracks")) {
    const extra = newUnknownKeys(t, oldTracks.get(t.id), TRACK_KEYS);
    if (extra.length) refused.push(unknownFieldsText(name("track", t), extra, TRACK_KEYS, TRACK_FIELD_NAMES));
    // Only the values this change sets: a value saved before stays the editor's business.
    const prior = oldTracks.get(t.id) ?? {};
    const values = docTrackValues.safeParse(
      Object.fromEntries(
        Object.entries(t).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(prior[k])),
      ),
    );
    if (!values.success)
      refused.push(
        `${name("track", t)}: ` +
          values.error.issues
            .slice(0, 5)
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
      );
    const problems: string[] = [];
    const points = Array.isArray(t.points) ? (t.points as unknown[]) : [];
    points.forEach((p, i) => {
      if (!xy.safeParse(p).success) problems.push(`points.${i} needs x and y, m from the railway's origin`);
    });
    for (const end of ["start", "end"] as const) {
      const a = t[end] as Record<string, unknown> | null | undefined;
      if (!a || typeof a !== "object") continue;
      if (a.type === "free" && !xy.safeParse(a).success)
        problems.push(`${end} is a free end and needs x and y, m from the railway's origin`);
      if (a.type === "station" && !stations.has(a.station))
        problems.push(`${end} is at station ${String(a.station)}, which the railway does not have`);
    }
    if (problems.length) refused.push(`${name("track", t)}: ${problems.slice(0, 5).join("; ")}`);
  }
  const oldSwitches = byId("switches");
  for (const sw of changed("switches")) {
    const extra = newUnknownKeys(sw, oldSwitches.get(sw.id), SWITCH_KEYS);
    if (extra.length) refused.push(unknownFieldsText(name("switch", sw), extra, SWITCH_KEYS));
  }
  // A station new in the railway that no track reaches: add_rail_station leaves it so too, but says to join it.
  const reached = new Set(
    tracks.flatMap((t) =>
      [t.start, t.end].flatMap((a) =>
        a && typeof a === "object" && (a as { type?: unknown }).type === "station"
          ? [(a as { station?: unknown }).station]
          : [],
      ),
    ),
  );
  for (const st of list(next, "stations"))
    if (!oldStations.has(st.id) && !reached.has(st.id))
      warnings.push(`${name("station", st)} is at no track's end yet: join it with add_rail_track`);
  return { refused, warnings };
}

/** Purpose: a rail line's fields as the railway tool keeps them: bands and short turns in its own shape. */
function lineAsk(a: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a };
  const bands = a.bands as { from_min: number; to_min: number; headway_min: number }[] | undefined;
  if (bands)
    out.bands = bands.map((b) => ({ fromMin: b.from_min, toMin: b.to_min, headwayMin: b.headway_min }));
  const turns = a.short_turns as
    | { at: number; every?: number; share?: number; window_from_min?: number; window_to_min?: number }[]
    | undefined;
  if (turns)
    out.short_turns = turns.map((s) => ({
      at: s.at,
      trips:
        s.every !== undefined
          ? { every: s.every }
          : s.share !== undefined
            ? { share: s.share }
            : { fromMin: s.window_from_min ?? NaN, toMin: s.window_to_min ?? NaN },
    }));
  return out;
}

/** What the railway tools need. */
export interface RailToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the railway tools (with the Tables tab's calculations made on the server). */
export function registerRailTools(h: RunToolHost, d: RailToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const write = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  } as const;
  const remove = { ...write, destructiveHint: true } as const;

  const edit = async (
    tool: string,
    a: { project_id: string; base_version: number | null } & Record<string, unknown>,
    ask: Record<string, unknown> & { action: string },
    dryRun = false,
  ) => {
    let r;
    try {
      r = await d.projectRuns.railwayEdit(
        { ...actor, agent: { connectionId: h.connectionId, client: h.clientName, tool } },
        a.project_id,
        ask,
        a.base_version,
        dryRun,
      );
    } catch (e) {
      const stale = staleBaseText("railway", a.base_version, e);
      if (stale) throw new RailToolError(stale);
      // A batch names its failed change by the tool the agent sent, not the bundle's action.
      if (ask.action === "batch" && e instanceof BadRequestException)
        throw new RailToolError(
          e.message.replace(
            /^(.*?change \d+(?: of \d+)? \()(\w+)\)/,
            (_m, head: string, action: string) => `${head}${TOOL_OF_ACTION[action] ?? action})`,
          ),
        );
      throw e;
    }
    if (r.dry_run)
      return {
        saved: false,
        dry_run: true,
        kind: "railway",
        // The saved railway the changes were made on: the one saved now, whichever version was named.
        checked_on_version: r.updatedAt ? r.version : null,
        ...(r.items
          ? {
              changes: r.items.map((it, i) => ({
                change: i + 1,
                tool: TOOL_OF_ACTION[it.action] ?? it.action,
                made: it.made,
                ...(it.made_ids ? { made_ids: it.made_ids } : {}),
              })),
            }
          : {}),
        ...(r.joined ? { joined: r.joined } : {}),
        check: r.check,
        railway: r.summary,
        findings: r.findings,
        ...(r.truncated ? { findings_truncated: true } : {}),
        line_problems: r.line_problems,
        ...(r.terrain ? { terrain: `checked without ground heights: ${r.terrain}` } : {}),
        ...(r.streets
          ? { streets: `checked without some streets, so level crossings may be missing: ${r.streets}` }
          : {}),
        note:
          "Not saved: a dry run. The changes were made on the railway as saved now and built by the railway tool's " +
          "engine; check compares its Checks before and after them (errors and warnings, the rules whose count " +
          "changes, the errors they add, the switches they move). To save them, send the same changes again " +
          "without dry_run, with base_version = checked_on_version (if someone saved since, check again).",
      };
    return {
      // Nothing changed (a join with no ends to join): no new version; version is the one already saved.
      saved: !r.unchanged,
      kind: "railway",
      version: r.version,
      previous_version: a.base_version,
      updated_at: r.updatedAt,
      made: r.made,
      ...(r.made_ids ? { made_ids: r.made_ids } : {}),
      ...(r.joined ? { joined: r.joined } : {}),
      ...(r.tidied ? { tidied: r.tidied } : {}),
      ...(r.versions
        ? {
            versions: r.versions,
            versions_note:
              "new versions for the scenario worked in and the later ones: from keeps the old form in the earlier " +
              "scenarios; use to in this scenario and after it",
          }
        : {}),
      ...(r.skipped
        ? {
            skipped: r.skipped,
            skipped_note:
              "no line on offer has these keys (taken over since they were listed), so they were left out; the other lines were taken over",
          }
        : {}),
      ...(r.items
        ? {
            changes: r.items.map((it, i) => ({
              change: i + 1,
              tool: TOOL_OF_ACTION[it.action] ?? it.action,
              made: it.made,
              ...(it.made_ids ? { made_ids: it.made_ids } : {}),
            })),
          }
        : {}),
      railway: r.summary,
      findings: r.findings,
      ...(r.truncated ? { findings_truncated: true } : {}),
      line_problems: r.line_problems,
      ...(r.terrain ? { terrain: `checked without ground heights: ${r.terrain}` } : {}),
      ...(r.streets
        ? { streets: `checked without some streets, so level crossings may be missing: ${r.streets}` }
        : {}),
      note: r.unchanged
        ? "Built by the railway tool's engine; findings are its Checks, errors first. Nothing changed, so nothing was saved."
        : "Saved and built by the railway tool's engine; findings are its Checks, errors first. Everyone with the project open sees the change; it is in the project's audit trail.",
    };
  };
  /** The arguments of a tool without the project and version, as the change the bundle takes. */
  const rest = (a: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(a).filter(([k]) => k !== "project_id" && k !== "base_version"));
  /** The stage a change is made in, when the agent named one. */
  const inStage = (a: { scenario?: string }) => (a.scenario ? { scenario: a.scenario } : {});

  server.registerTool(
    "check_railway",
    {
      title: "Check railway",
      description:
        "The railway tool's checks of a project's saved railway, as its Checks list shows them: the railway built " +
        "with its terrain heights and the OpenStreetMap streets under it, its errors and warnings (curves, gradients, " +
        "platforms, turnbacks, crossings, level crossings…) with the station, track or switch each is about, its " +
        "size, and the service lines the timetables cannot run yet. Its catalogue lists what the tool builds with " +
        "(turnouts, slip elements, trains of the vehicles the project uses), the switches, signals, diamond crossings " +
        "and yards drawn, with their ids, and the level crossings: where street-level track crosses an OSM street or " +
        "path, which the tool finds from the streets itself (they are not drawn), with the street, its OSM highway " +
        "class, the protection (barriers, traffic_signals, path_gates, marked) and whether it needs special safety " +
        "measures. A large railway's answer is long: name the parts to give with parts (the summary always comes), " +
        "and read the switches, signals, diamond crossings, yards and level crossings in pieces with from and count, " +
        "which give the totals and next_from. The findings come errors first, the first 60 by default; read them " +
        "all in pieces with findings_from and findings_count, or only those about some stations, tracks or " +
        "switches (elements), of some severities or within a box: the answer then gives findings_total and " +
        "findings_next_from. Accepted findings leave the list, so after a change (railway_version moves on) read " +
        "from 0 again: findings_next_from from before the change skips findings.",
      inputSchema: {
        project_id: projectId,
        scenario: scenarioId
          .optional()
          .describe(
            "check what this project scenario (stage) shows, from list_project_scenarios; default every scenario's objects together",
          ),
        parts: z
          .array(z.enum(CHECK_PARTS))
          .min(1)
          .optional()
          .describe(
            "the parts to give besides the summary: findings, line_problems, builds_with (turnouts, slip elements, " +
              "trains), switches, signals, diamonds, yards, level_crossings; default all",
          ),
        from: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "the position of the first switch, signal, diamond crossing, yard and level crossing to give (default 0)",
          ),
        count: z
          .number()
          .int()
          .min(1)
          .max(MAX_CHECK_PIECE)
          .optional()
          .describe(`how many of each to give from from (at most ${MAX_CHECK_PIECE}; default all)`),
        findings_from: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("the position of the first finding to give, of those the filters keep (default 0)"),
        findings_count: z
          .number()
          .int()
          .min(1)
          .max(MAX_FINDINGS_PIECE)
          .optional()
          .describe(
            `how many findings to give from findings_from (at most ${MAX_FINDINGS_PIECE}; default 60)`,
          ),
        elements: z
          .array(elementId)
          .min(1)
          .max(500)
          .optional()
          .describe("only the findings about these stations, tracks or switches, by id"),
        severity: z
          .array(z.enum(["error", "warning", "info"]))
          .min(1)
          .optional()
          .describe("only the findings of these severities"),
        within: z
          .tuple([
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
            z.number().min(-180).max(180),
            z.number().min(-90).max(90),
          ])
          .optional()
          .describe("only the findings within this box: [west, south, east, north] in degrees"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(
      "project:read",
      async (a: {
        project_id: string;
        scenario?: string;
        parts?: CheckPart[];
        from?: number;
        count?: number;
        findings_from?: number;
        findings_count?: number;
        elements?: number[];
        severity?: string[];
        within?: [number, number, number, number];
      }) => {
        const paged =
          a.findings_from !== undefined ||
          a.findings_count !== undefined ||
          a.elements !== undefined ||
          a.severity !== undefined ||
          a.within !== undefined;
        const r = await d.projectRuns.railwayChecks(
          actor,
          a.project_id,
          a.scenario,
          paged
            ? {
                ...(a.findings_from !== undefined ? { from: a.findings_from } : {}),
                ...(a.findings_count !== undefined ? { count: a.findings_count } : {}),
                ...(a.elements ? { elements: a.elements } : {}),
                ...(a.severity ? { severity: a.severity } : {}),
                ...(a.within ? { within: a.within } : {}),
              }
            : undefined,
        );
        if (!r) return { railway: null, note: "The project has no railway drawn." };
        return railwayCheckPiece(r, a);
      },
    ),
  );

  const statuses = z
    .array(z.enum(["active", "construction", "disused", "abandoned", "preserved"]))
    .max(5)
    .optional()
    .describe("OSM statuses to take, as the tool's Status filter; default all");
  const kinds = z
    .array(z.enum(["rail", "narrow_gauge", "light_rail", "tram", "subway"]))
    .max(5)
    .optional()
    .describe("OSM railway kinds to take, as the tool's Kind filter; default all five");

  server.registerTool(
    "list_existing_railways",
    {
      title: "List existing railways",
      description:
        "The existing railways of the project's OpenStreetMap import (read live for a project area without one) " +
        "that the railway tool's \"Take over existing " +
        'railway" offers, with its Status and Kind filters: each line from junction to junction with a point inside ' +
        "the project area (kept whole), parallel tracks paired into double track, fitted with curves; its key, name, " +
        "kind, status, siding or yard, proposed mode, single or double, length, gauge, power and speed from OSM, " +
        "what OSM does not say (guessed) and how far the fit lies from OSM. Lines already taken over are not " +
        "offered. Also osm_changes: what changed in OSM under tracks taken over before (ways deleted, reshaped, " +
        "retagged or split, new ways joining, the status, speed and gauge OSM gives now), as the railway panel lists " +
        "it after an OSM refresh; nothing is changed. Take lines over with take_over_existing_railways.",
      inputSchema: {
        project_id: projectId,
        statuses,
        kinds,
        limit: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("most lines to list, longest first; default 200 (total counts them all)"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(
      "project:read",
      async (a: { project_id: string; statuses?: string[]; kinds?: string[]; limit?: number }) => {
        const r = await d.projectRuns.railwayExisting(actor, a.project_id, {
          ...(a.statuses ? { statuses: a.statuses } : {}),
          ...(a.kinds ? { kinds: a.kinds } : {}),
          ...(a.limit ? { limit: a.limit } : {}),
        });
        if (!r)
          return {
            lines: [],
            note:
              "The project has no OpenStreetMap import, and its area is missing or too large to read railways live " +
              "(over 10,000 km²); draw a station or line first so an area that follows the drawing forms, set the area " +
              "(set_project_area), or import it (get_map_data_status, import_osm).",
          };
        return {
          ...r,
          listed: r.lines.length,
          note:
            "key names a line for take_over_existing_railways' lines. Taking over keeps each line's OSM ways, so " +
            "osm_changes can list what a later OSM import changes under it.",
        };
      },
    ),
  );

  server.registerTool(
    "take_over_existing_railways",
    {
      title: "Take over existing railways",
      description:
        "Take existing railways of the project's OpenStreetMap import (read live for a project area without one) " +
        "over as tracks of the railway, as the railway " +
        'tool\'s "Take over existing railway" does: the lines the filters keep (or only those whose keys you give, ' +
        "from list_existing_railways), each one track between free ends with its fitted corners, radii and levels, " +
        "single or double, its power from OSM, sidings and yards as storage tracks, marked as existing (kept), with " +
        "its OSM ways and what OSM did not say. Ends that meet are joined as join_rail_track_ends joins them. One mode " +
        "for all, or each line's own proposed from OSM. Owners and " +
        "Editors; saves the railway as a new version and gives the new tracks' ids and the tool's findings.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: madeMembers,
        statuses,
        kinds,
        lines: z
          .array(z.number().int())
          .min(1)
          .max(20000)
          .optional()
          .describe(
            "keys of the lines to take, from list_existing_railways; default every line the filters keep. Keys no " +
              "longer on offer (taken over since) are left out and listed as skipped",
          ),
        mode: mode
          .nullable()
          .optional()
          .describe("one mode for all; null or absent: each line's own from OSM"),
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("take_over_existing_railways", a, { action: "take_over", ...rest(a) }),
    ),
  );

  server.registerTool(
    "add_rail_station",
    {
      title: "Add rail station",
      description:
        "Add a station to a project's railway, as the railway tool's Station tool does: placed at a map point, an " +
        "island platform by default, the design's platform length, at street level. A point within 10 m of a " +
        "drawn track's centre line puts it on the track, as dropping it there does, unless rotation_deg is more " +
        "than 15° across the track (an interchange): moved along the track to where it fits (at most its own " +
        "length), turned along it and its curve, at the track's level, the track running through it, made_ids the " +
        "two tracks it was split into. Where it cannot go on the track (near its end, in a switch, fewer station " +
        "tracks than the track has), or within 30 m of it, it is placed as asked but turned along the track unless " +
        "rotation_deg is given. " +
        "Elsewhere set rotation_deg so the platforms follow the line, then join it with add_rail_track. On a " +
        "project without a railway, network_mode " +
        "sets the railway's mode (default metro). Owners and Editors; saves the railway as a new version.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...addStationArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_station", a, { action: "add_station", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_station",
    {
      title: "Change rail station",
      description:
        "Change a station of a project's railway: move it (lonlat), turn it, rename it, change its level, " +
        "platforms, length, mode, facilities or notes. Tracks joined to it follow. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...changeStationArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_station", a, { action: "change_station", ...rest(a) }),
    ),
  );

  server.registerTool(
    "add_rail_track",
    {
      title: "Add rail track",
      description:
        "Draw a track, as the railway tool's Track tool does: from a station or map point, through corner points " +
        "(via), to a station or map point. At a station it joins the end facing the track, on the station tracks a " +
        "train runs straight through on unless station_tracks names others; the straight leads out of the stations are worked out as in the tool. A " +
        "track whose free end meets another's free end joins it. Double track at street level by default. Owners and " +
        "Editors; the answer gives the new track's id and the tool's findings.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...addTrackArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_track", a, { action: "add_track", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_track",
    {
      title: "Change rail track",
      description:
        "Change a track of a project's railway: its corner points (via replaces them all), name, single or double " +
        "track, level, power, use (running or storage), track bed, tunnel method, structure (what carries the " +
        "whole track where it is elevated, not one stretch), existing, land, mode, " +
        "construction (new, keep, renew, upgrade or abandoned), " +
        "the curve radius and level at each corner (corners), the leads and their radii at the ends, the direction " +
        "trains run on each track, its storage role, stretches built as one track, its bridges, viaducts and " +
        "tunnels on stretches (structures, from_m to to_m), and the station tracks its ends join. " +
        "tidy_m tidies a line drawn with many close points, whose curves are too tight for its speed (the answer's " +
        "tidied says how many points went and how far the line moved; bridges, tunnels, single stretches and " +
        "signals on it stay where they are). " +
        "Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...changeTrackArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_track", a, { action: "change_track", ...rest(a) }),
    ),
  );

  server.registerTool(
    "remove_rail_element",
    {
      title: "Remove rail element",
      description:
        "Remove a station, track, switch, signal or system changeover point from a project's railway, as the railway tool's Delete does: " +
        "tracks joined to a removed station keep their shape with a free end; a removed track takes its switches " +
        "with it. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        id: elementId.describe("the element's id"),
      },
      annotations: remove,
    },
    run(
      "project:write",
      (a: { project_id: string; base_version: number | null; id: number; scenario?: string }) =>
        edit("remove_rail_element", a, { action: "remove", id: a.id, ...inStage(a) }),
    ),
  );

  server.registerTool(
    "add_rail_service_line",
    {
      title: "Add rail service line",
      description:
        "Add a service line to a project's railway, as the railway tool's Service lines do: its stations in order, " +
        "the train (by default the one that suits the platforms, of the vehicles the project uses), the headways in " +
        "and out of the peaks and the service hours (default 05:00 to 24:00 with the mode's headways). Owners and " +
        "Editors; line_problems says what the timetables still need.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...lineFields,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_service_line", a, { action: "add_line", ...lineAsk(rest(a)) }),
    ),
  );

  server.registerTool(
    "change_rail_service_line",
    {
      title: "Change rail service line",
      description:
        "Change a service line of a project's railway: stations (the whole list), train, units, headways, service " +
        "hours, service bands, short turns, dwell, turnaround, reversals, recovery margin, name or colour. Owners and " +
        "Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        line: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe("the line's id, or its name when no other line has it"),
        ...lineFields,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_service_line", a, { action: "change_line", ...lineAsk(rest(a)) }),
    ),
  );

  server.registerTool(
    "remove_rail_service_line",
    {
      title: "Remove rail service line",
      description: "Remove a service line from a project's railway. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        line: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe("the line's id, or its name when no other line has it"),
      },
      annotations: remove,
    },
    run(
      "project:write",
      (a: { project_id: string; base_version: number | null; line: string; scenario?: string }) =>
        edit("remove_rail_service_line", a, { action: "remove_line", line: a.line, ...inStage(a) }),
    ),
  );

  server.registerTool(
    "join_rail_track_ends",
    {
      title: "Join rail track ends",
      description:
        "Join the free ends of a project's tracks that meet: two ends " +
        "on one spot (the same OSM node, or within 0.5 m) of tracks of the same kind become one track; where three " +
        "or more meet, the straightest two become one track and the others leave it by a turnout (a double junction " +
        "for double track off double track); a free end on another track (at one of its OSM nodes, or within 1 m) " +
        "leaves it by a turnout there. Ends of tracks that differ (number of tracks, mode, power, construction, OSM " +
        "status, speed or gauge) stay two tracks that meet, except a double and a single track whose ends alone meet " +
        "on a spot: they meet in a merge on the double track's centre line. Owners and Editors; joined says how many " +
        "pairs became one track and how many switches and merges were added. With dry_run the join is made on the " +
        "railway as saved now and checked, and nothing is saved: joined and check (the errors and warnings before " +
        "and after, as apply_rail_changes gives them) say what it would do.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: madeMembers,
        tracks: z
          .array(elementId)
          .min(1)
          .max(20000)
          .optional()
          .describe("the tracks whose free ends to join (read_project_data railway); default every track"),
        dry_run: z
          .boolean()
          .optional()
          .describe(
            "true: make and check the join on the railway as saved now, compare its checks before and after, and save nothing (base_version is then not needed to match)",
          ),
      },
      annotations: write,
    },
    run(
      "project:write",
      ({ dry_run, ...a }: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
        edit("join_rail_track_ends", a, { action: "join_ends", ...rest(a) }, dry_run === true),
    ),
  );

  server.registerTool(
    "add_rail_switch",
    {
      title: "Add rail switch",
      description:
        "Put a switch on a track of a project's railway, as the railway tool's Switch tool does: a turnout, a " +
        "double junction, a crossover or a scissors crossover, at the track point nearest near (within 30 m). " +
        "Crossovers take the length their element needs. element is a turnout id from check_railway's catalogue " +
        "(default: the design's choice for the mode). A track can then branch from the turnout's free leg " +
        "(add_rail_track from {switch}). Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...addSwitchArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_switch", a, { action: "add_switch", ...rest(a) }),
    ),
  );

  server.registerTool(
    "add_rail_crossovers",
    {
      title: "Add rail crossovers between separate tracks",
      description:
        "Put a crossover between two separate single tracks side by side, or a ladder of crossovers across " +
        "several, as the railway tool's Crossover tool does when its tracks are clicked one after the other. near " +
        "gives a point on each track in order (within 30 m of it). The first crossover is centred on near[0]: a " +
        "turnout on each track, facing each other, and a straight track between their branches. Each next one starts " +
        "where the last came onto its track and leads on the same way, so a train from the first track reaches every " +
        "track of the ladder (an end station's throat). The tracks must be straight and parallel (within 1°) over each " +
        "crossover, and far enough apart for the turnouts' branches to meet. For a double track use add_rail_switch " +
        "with kind crossover. element is a turnout id from check_railway's catalogue (default: the design's choice " +
        "for the mode). Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...addCrossoversArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_crossovers", a, { action: "add_crossovers", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_switch",
    {
      title: "Change rail switch",
      description:
        "Change a switch of a project's railway: its turnout element, the side it diverges to, the direction it " +
        "faces, flip a crossover, move it along its track (along_m), or its notes. A merge (a double track flowing " +
        "into a single track at its end) takes only element and note. To remove a merge use remove_rail_element; " +
        "making its double track single (change_rail_track tracks 1) removes it too. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...changeSwitchArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_switch", a, { action: "change_switch", ...rest(a) }),
    ),
  );

  server.registerTool(
    "add_rail_signal",
    {
      title: "Add rail signal",
      description:
        "Place a signal by the track nearest near, as the railway tool's Signal tool does (the engine generates " +
        "main and block signals by itself; add one where the generated ones are not enough). Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...addSignalArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_signal", a, { action: "add_signal", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_signal",
    {
      title: "Change rail signal",
      description:
        "Change a signal of a project's railway, generated or placed: move it (near), its kind, facing, name or " +
        "speed. Changing a generated signal replaces it with a placed one, as in the tool. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        ...changeSignalArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_signal", a, { action: "change_signal", ...rest(a) }),
    ),
  );

  const changeoverProps = {
    name: z.string().trim().max(60).optional(),
    modes: z
      .array(mode)
      .max(7)
      .optional()
      .describe(
        "the railway systems whose trains may pass; default (or empty) those of the tracks that join there",
      ),
    vehicles: z
      .array(z.string().max(100))
      .max(50)
      .optional()
      .describe(
        "the trains (ids from check_railway's builds_with) that may pass; default (or empty) any of those systems",
      ),
  };

  server.registerTool(
    "add_rail_changeover",
    {
      title: "Add rail system changeover point",
      description:
        "Place a system changeover point, as the railway tool's Changeover tool does: where tracks of two railway " +
        "systems join on purpose (a tram-train link, light rail onto a regional line). A join of two systems within " +
        '25 m of it is then information, not the warning "joins … track of another system". Give near as the ' +
        "join's place: the finding's at, or the track end where the two tracks meet. A different gauge stays an " +
        "error. Remove one with remove_rail_element. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        near: lonlat.describe("where the two systems' tracks join, [longitude, latitude]"),
        ...changeoverProps,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("add_rail_changeover", a, { action: "add_changeover", ...rest(a) }),
    ),
  );

  server.registerTool(
    "change_rail_changeover",
    {
      title: "Change rail system changeover point",
      description:
        "Change a system changeover point of a project's railway: move it (near), or its name, systems or trains. " +
        "check_railway's findings name changeover points by id. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        changeover: elementId.describe("the changeover point's id"),
        near: lonlat.optional().describe("its new place, [longitude, latitude]"),
        ...changeoverProps,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("change_rail_changeover", a, { action: "change_changeover", ...rest(a) }),
    ),
  );

  server.registerTool(
    "reset_rail_signals",
    {
      title: "Reset rail signals",
      description:
        "Remove every placed signal and bring back every generated one removed, as the railway tool's Reset " +
        "signals does. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, scenario: stage },
      annotations: remove,
    },
    run("project:write", (a: { project_id: string; base_version: number | null; scenario?: string }) =>
      edit("reset_rail_signals", a, { action: "reset_signals", ...inStage(a) }),
    ),
  );

  server.registerTool(
    "set_rail_yard",
    {
      title: "Set rail yard",
      description:
        "Make or change a depot yard of a project's railway, as the railway tool's Yards do: its name, the storage " +
        "tracks it is made of, and whether it charges and cleans trains. Without yard, a new yard is made. Owners " +
        "and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        yard: elementId.optional().describe("the yard's id to change; leave out to make a new yard"),
        name: z.string().trim().max(120).optional(),
        tracks: z.array(elementId).max(200).optional().describe("the storage tracks of the yard"),
        charging: z.boolean().optional(),
        cleaning: z.boolean().optional(),
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("set_rail_yard", a, { action: "set_yard", ...rest(a) }),
    ),
  );

  server.registerTool(
    "remove_rail_yard",
    {
      title: "Remove rail yard",
      description: "Remove a depot yard of a project's railway; its tracks stay. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, scenario: stage, yard: elementId },
      annotations: remove,
    },
    run(
      "project:write",
      (a: { project_id: string; base_version: number | null; yard: number; scenario?: string }) =>
        edit("remove_rail_yard", a, { action: "remove_yard", yard: a.yard, ...inStage(a) }),
    ),
  );

  server.registerTool(
    "set_rail_slip",
    {
      title: "Set rail slip",
      description:
        "Put a single or double slip in a diamond crossing of a project's railway, so trains can turn between the " +
        "crossing tracks, or take it out (element null). The diamonds and slip elements are in check_railway's " +
        "catalogue. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        crossing: z
          .string()
          .min(1)
          .max(100)
          .describe("the diamond crossing's id from check_railway's catalogue"),
        element: z
          .string()
          .max(100)
          .nullable()
          .describe("slip element id from the catalogue; null removes the slip"),
        side: z
          .number()
          .int()
          .min(0)
          .max(1)
          .optional()
          .describe("single slips: which turning route (0 or 1)"),
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("set_rail_slip", a, { action: "set_slip", ...rest(a) }),
    ),
  );

  server.registerTool(
    "accept_rail_finding",
    {
      title: "Accept rail finding",
      description:
        "Accept a finding of the railway tool with a reason, as its Checks' Accept does: a tight curve, a stretch " +
        "steeper than the maximum gradient, a bay or loop station track, or a turnout kept on a tight curve. Only " +
        "findings with an accept field can " +
        "be accepted; pass it as it is. The finding then no longer shows. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        ...acceptFindingArgs,
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("accept_rail_finding", a, { action: "accept_finding", ...rest(a) }),
    ),
  );

  server.registerTool(
    "accept_rail_findings",
    {
      title: "Accept rail findings",
      description:
        "Accept many findings of the railway tool at once, each with its reason, as accept_rail_finding does one by " +
        "one, and save the railway once (one new version for all of them). Pass each finding's accept field with " +
        "its reason. A finding already accepted takes the new reason. Nothing is saved when a track or switch is " +
        "not there. " +
        "Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        findings: z
          .array(
            findingAt.extend({
              reason: z.string().trim().min(1).max(500).describe("why it is acceptable"),
            }),
          )
          .min(1)
          .max(MAX_ACCEPT)
          .describe(`the findings' accept fields, each with its reason (at most ${MAX_ACCEPT})`),
      },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("accept_rail_findings", a, { action: "accept_findings", ...rest(a) }),
    ),
  );

  /** One change of apply_rail_changes: the tool it stands for and that tool's fields. */
  const batchChange = (tool: BatchTool, args: z.ZodRawShape) =>
    z.strictObject({ tool: z.literal(tool), ...args });
  server.registerTool(
    "apply_rail_changes",
    {
      title: "Apply many rail changes",
      description:
        `Make up to ${MAX_RAIL_CHANGES} railway changes in one call and save the railway once (one new version), ` +
        "instead of one call and one version each: halts and stations and their platforms, tracks and their " +
        "levels, corner points or structures, switches and passing loops (crossovers), signals and speed signs, and " +
        "accepted findings. Each change names its tool in tool and takes that tool's fields, without project_id, " +
        "base_version and scenario, which apply to the whole batch: add_rail_station, change_rail_station, " +
        "add_rail_track, change_rail_track, add_rail_switch, add_rail_crossovers, change_rail_switch, " +
        "add_rail_signal, change_rail_signal, accept_rail_finding. The changes are made in order, each on the " +
        "railway as the ones before left it, exactly as their own tools make them, and the railway is checked once " +
        "at the end. All or nothing: when one change cannot be made, nothing is saved and the answer names that " +
        "change (change n of m) and why. On a very large railway a batch that would take too long stops the same " +
        "way and says how many changes to send at once. changes in the answer gives each change's made id in order. A change " +
        "cannot name an element an earlier change of the same batch makes: use two batches. With dry_run the changes " +
        "are made on the railway as saved now and checked, and nothing is saved: check gives the errors and " +
        "warnings before and after, the rules whose count changes, the errors added and the switches moved, so a " +
        "change can be checked before it is saved. A dry run builds the whole railway twice (before and after), so " +
        "on a large railway it takes up to twice as long as the save and holds the project's railway turn meanwhile: " +
        "check a few changes at a time, then save them. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        changes: z
          .array(
            z.discriminatedUnion("tool", [
              batchChange("add_rail_station", addStationArgs),
              batchChange("change_rail_station", changeStationArgs),
              batchChange("add_rail_track", addTrackArgs),
              batchChange("change_rail_track", changeTrackArgs),
              batchChange("add_rail_switch", addSwitchArgs),
              batchChange("add_rail_crossovers", addCrossoversArgs),
              batchChange("change_rail_switch", changeSwitchArgs),
              batchChange("add_rail_signal", addSignalArgs),
              batchChange("change_rail_signal", changeSignalArgs),
              batchChange("accept_rail_finding", acceptFindingArgs),
            ]),
          )
          .min(1)
          .max(MAX_RAIL_CHANGES)
          .describe(
            `the changes in order, at most ${MAX_RAIL_CHANGES}: each {"tool": name, ...that tool's fields}`,
          ),
        dry_run: z
          .boolean()
          .optional()
          .describe(
            "true: make and check the changes on the railway as saved now, compare its checks before and after, and save nothing (base_version is then not needed to match)",
          ),
      },
      annotations: write,
    },
    run(
      "project:write",
      (a: {
        project_id: string;
        base_version: number | null;
        scenario?: string;
        changes: ({ tool: BatchTool } & Record<string, unknown>)[];
        dry_run?: boolean;
      }) =>
        edit(
          "apply_rail_changes",
          a,
          {
            action: "batch",
            ...inStage(a),
            changes: a.changes.map(({ tool, ...fields }) => {
              // Never trust the name alone: the schema already refused any other tool.
              const action = BATCH_TOOLS[tool];
              if (!action) throw new RailToolError(`${String(tool)} cannot be in a batch`);
              return { ...fields, action };
            }),
          },
          a.dry_run === true,
        ),
    ),
  );

  server.registerTool(
    "withdraw_rail_finding",
    {
      title: "Withdraw accepted rail finding",
      description:
        "Withdraw the acceptance of a railway finding, so it shows again. Pass the accepted finding as " +
        "accept_rail_finding took it. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, scenario: stage, finding: findingAt },
      annotations: write,
    },
    run("project:write", (a: Record<string, unknown> & { project_id: string; base_version: number | null }) =>
      edit("withdraw_rail_finding", a, { action: "withdraw_finding", ...rest(a) }),
    ),
  );

  server.registerTool(
    "publish_rail_timetable",
    {
      title: "Publish rail timetable",
      description:
        "Publish the timetable of a project's railway, as Sim Lab's Run does in the page: the railway is built " +
        "with every ground height, the network is checked, every day type with lines is planned with the " +
        "project's calendar and running values, and the weekday's trains are saved as the project's rail " +
        "timetable of the scenario published: each scenario keeps its own latest one, the journey planner rides " +
        "the scenario shown's, and the server's runs, Tables and exports the base scenario's (in a project with " +
        "stages, pass the base's id as scenario to change what they read). Takes a while on large networks. The " +
        "answer gives each line's trips, trains and running times with what could not run, and the network " +
        "check's findings. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion.describe(
          "the version of the railway you checked (get_project or a railway tool gave it); the timetable is of that railway",
        ),
        scenario: scenarioId
          .optional()
          .describe(
            "publish the timetable of what this project scenario (stage) shows, as Run in Sim Lab plans the scenario chosen under Map layers; default every scenario's objects together, saved as the base's only in a project without stages and else as no scenario's (no journey planner, run or export reads it)",
          ),
      },
      annotations: write,
    },
    run(
      "project:write",
      async (a: { project_id: string; base_version: number | null; scenario?: string }) => {
        let r;
        try {
          r = await d.projectRuns.railwayPublish(
            {
              ...actor,
              agent: { connectionId: h.connectionId, client: h.clientName, tool: "publish_rail_timetable" },
            },
            a.project_id,
            a.base_version,
            a.scenario,
          );
        } catch (e) {
          if (e instanceof ConflictException)
            throw new RailToolError(
              "someone saved the railway or its timetable since you read it, so nothing was published; read the railway again and publish again",
            );
          throw e;
        }
        if (r.version === null)
          return {
            published: false,
            error: r.error,
            lines: r.lines,
            checks: r.checks,
            note: "Nothing was saved; the timetable the project had stays.",
          };
        // The headline counts the weekday's trips that run against those planned (O91: "trips: 119" read as the
        // whole timetable while 83 more could not run).
        const ran = r.lines.reduce((n, l) => n + (typeof l.trips === "number" ? l.trips : 0), 0);
        const notRun = r.lines.reduce(
          (n, l) => n + (Array.isArray(l.trips_not_run) ? l.trips_not_run.length : 0),
          0,
        );
        return {
          summary:
            `${ran} of ${ran + notRun} planned weekday trips run` +
            (notRun > 0 ? `; ${notRun} could not run (each line's trips_not_run says why).` : "."),
          published: true,
          kind: "rail-timetable",
          version: r.version,
          updated_at: r.updatedAt,
          trips: r.trips,
          days: r.days,
          lines: r.lines,
          checks: r.checks,
          note: "Saved as the project's rail timetable. Everyone with the project open sees it; it is in the project's audit trail.",
        };
      },
    ),
  );
}
