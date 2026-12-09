/**
 * The railway tool's edits for agents (batch 5): stations, tracks and service lines changed the way the Create
 * tab's railway tool changes them, with its own document functions (`doc.ts`, `serviceLines.ts`, `trackEnds.ts`)
 * and its engine, which places a track's connections at a station end and works out its leads. Each edit builds
 * the railway with its terrain heights and gives the tool's findings, as its Checks list shows them.
 */
import { tNow } from "../i18n/i18n";
import { engineTextNow } from "../i18n/engine";
import { pickConnection } from "../features/railways/connectionPick";
import {
  addStation,
  autoLeads,
  deleteElement,
  emptyNetwork,
  fallbackStationName,
  kindOf,
  type LeadRule,
  type LocalConnection,
  newTrack,
  rememberIds,
  turnoutFacingBranch,
  update,
} from "../features/railways/doc";
import { sameAnchor } from "../features/railways/editorState";
import { loadRailEngine } from "../features/railways/engine";
import {
  addLine,
  lineProblem,
  removeLine,
  trainById,
  trainsFor,
  updateLine,
} from "../features/railways/serviceLines";
import { buildWithTerrain } from "../features/railways/terrainTiles";
import { joinAtFreeEnds } from "../features/railways/trackEnds";
import type {
  Anchor,
  Bed,
  Level,
  LonLat,
  Network,
  Pi,
  Power,
  RailEngine,
  RailMode,
  RailView,
  ServiceLine,
  Station,
  Structure,
  Track,
  TrackUse,
  TunnelMethod,
} from "../features/railways/types";
import { vehiclesOffFrom, type PreferencesDoc } from "../workspace/preferences";

/** One end of a track an agent draws: a station (the end facing the track), or a point on the map. */
export type TrackEndAsk = { station: number } | { lonlat: LonLat };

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
}

/** The properties of a service line an agent may set. */
export interface LineProps {
  name?: string;
  color?: string;
  stations?: number[];
  vehicle?: string;
  units?: number;
  first_min?: number;
  last_min?: number;
  peak_headway_min?: number;
  offpeak_headway_min?: number;
  dwell_s?: number | null;
  turnback_min?: number | null;
  reverse_at?: number[];
  recovery_share?: number | null;
}

/** A change to the railway an agent asks for, as the railway tool makes it. */
export type RailEditAsk =
  | ({ action: "add_station"; lonlat: LonLat; network_mode?: RailMode } & StationProps)
  | ({ action: "change_station"; station: number } & StationProps)
  | ({ action: "add_track"; from: TrackEndAsk; to: TrackEndAsk; via?: LonLat[] } & TrackProps)
  | ({ action: "change_track"; track: number; via?: LonLat[] } & TrackProps)
  | { action: "remove"; id: number }
  | ({ action: "add_line" } & LineProps)
  | ({ action: "change_line"; line: string } & LineProps)
  | { action: "remove_line"; line: string };

/** A finding of the railway tool. */
export interface RailFinding {
  severity: string;
  text: string;
  /** The station, track or switch it is about. */
  element: number | null;
  at: LonLat | null;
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
  /** A service line the timetables cannot run yet, with why. */
  line_problems: { line: string; problem: string }[];
  /** Why the ground heights did not load, or null: gradients and levels are then checked without them. */
  terrain: string | null;
}

/** Most findings given back. */
export const MAX_FINDINGS = 60;

/** Purpose: the findings of a build, errors first, then warnings, then information, accepted ones left out. */
export function railFindings(view: RailView): RailFinding[] {
  const rank: Record<string, number> = { error: 0, warning: 1, info: 2, ok: 3 };
  return [...view.issues]
    .filter((i) => !i.accepted && i.severity !== "ok")
    .sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9))
    .slice(0, MAX_FINDINGS)
    .map((i) => ({
      severity: i.severity,
      text: engineTextNow({ text: i.text, msg: i.msg }),
      element: i.ref_id,
      at: i.at,
    }));
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Purpose: build a railway with its terrain heights, as the editor does. Output: the view, and why the heights did
 * not load (null when they did); the build without them otherwise.
 */
async function buildIt(
  e: RailEngine,
  doc: Network,
  heights: (points: LonLat[]) => Promise<(number | null)[]>,
): Promise<{ view: RailView; terrain: string | null }> {
  try {
    return { view: await buildWithTerrain(e, doc, heights), terrain: null };
  } catch (err) {
    return { view: e.build(doc, null), terrain: err instanceof Error ? err.message : String(err) };
  }
}

/** Purpose: what the change and its build give back. */
function done(
  doc: Network,
  view: RailView,
  terrain: string | null,
  made: number | string | null,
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
    findings: railFindings(view),
    line_problems: (doc.lines ?? []).flatMap((l) => {
      const p = lineProblem(doc, l);
      return p ? [{ line: l.name, problem: tNow(p) }] : [];
    }),
    terrain,
  };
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
] as const satisfies readonly (keyof StationProps)[];
const LINE_KEYS = [
  "name",
  "color",
  "stations",
  "vehicle",
  "units",
  "first_min",
  "last_min",
  "peak_headway_min",
  "offpeak_headway_min",
  "dwell_s",
  "turnback_min",
  "reverse_at",
  "recovery_share",
] as const satisfies readonly (keyof LineProps)[];

const pickKeys = <K extends string>(ask: Partial<Record<K, unknown>>, keys: readonly K[]) =>
  Object.fromEntries(keys.filter((k) => ask[k] !== undefined).map((k) => [k, ask[k]]));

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
  heights: (points: LonLat[]) => Promise<(number | null)[]>,
): Promise<RailEditDone> {
  const e = await loadRailEngine();
  try {
    let doc: Network;
    if (!railway || (!railway.stations.length && !railway.tracks.length && !(railway.lines?.length ?? 0))) {
      const first =
        ask.action === "add_station" ? ask.lonlat : ask.action === "add_track" ? endLonLat(ask.from) : null;
      if (!first) throw new Error("the project has no railway yet: add a station or a track first");
      doc =
        railway && railway.stations.length + railway.tracks.length === 0 && railway.origin
          ? {
              ...railway,
              ...(ask.action === "add_station" && ask.network_mode ? { mode: ask.network_mode } : {}),
            }
          : emptyNetwork((ask.action === "add_station" && ask.network_mode) || "metro", first);
    } else doc = structuredClone(railway);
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
    const checkLine = (l: ServiceLine) => {
      for (const id of l.stations) station(id);
      if (l.vehicle && !trainById(l.vehicle))
        throw new Error(
          `no train "${l.vehicle}" in the catalogue; trains of this mode: ${trainsFor(doc.mode)
            .map((t) => t.id)
            .join(", ")}`,
        );
      if (l.color && !/^#[0-9a-fA-F]{6}$/.test(l.color))
        throw new Error("color is #rrggbb, for example #1d4ed8");
    };
    const points = (via: LonLat[] | undefined, level: Level): Pi[] =>
      (via ?? []).map((ll) => {
        const [x, y] = local(ll);
        return { x, y, level };
      });
    let made: number | string | null = null;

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
        const posOf = (end: TrackEndAsk): [number, number] =>
          "lonlat" in end
            ? local(end.lonlat)
            : (() => {
                const s = station(end.station);
                return [s.x, s.y] as [number, number];
              })();
        const anchorAt = (end: TrackEndAsk, toward: [number, number], not: Anchor | null): Anchor => {
          if ("lonlat" in end) {
            const [x, y] = local(end.lonlat);
            return { type: "free", x, y, level };
          }
          const s = station(end.station);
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
        t = setProps(t, pickKeys(ask, TRACK_KEYS) as Partial<Track>);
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
        doc = d2;
        made = id;
        break;
      }
      case "change_track": {
        const old = track(ask.track);
        doc = update(doc, "tracks", ask.track, (t) => ({
          ...setProps(t, pickKeys(ask, TRACK_KEYS) as Partial<Track>),
          ...(ask.via ? { points: points(ask.via, ask.level ?? old.level) } : {}),
        }));
        made = ask.track;
        break;
      }
      case "remove": {
        const view = e.build(doc, null);
        const kind = kindOf(doc, ask.id, view.signals);
        if (!kind) throw new Error(`the railway has no station, track, switch or signal ${ask.id}`);
        const at = (a: Anchor): [number, number] | null => {
          const c = view.connections.find((x) => sameAnchor(x.anchor, a));
          return c ? local(c.lonlat) : null;
        };
        doc = deleteElement(doc, ask.id, at, view.signals);
        break;
      }
      case "add_line": {
        const view = e.build(doc, null);
        const [d, id] = addLine(doc, (view.params.platform_length_m ?? 120) - 5, {
          empty: true,
          vehiclesOff: vehiclesOffFrom(prefs),
          electrification: view.params.electrification,
        });
        const l = setProps(
          d.lines!.find((x) => x.id === id)!,
          pickKeys(ask, LINE_KEYS) as Partial<ServiceLine>,
        );
        checkLine(l);
        doc = updateLine(d, id, () => l);
        made = id;
        break;
      }
      case "change_line": {
        const old = line(ask.line);
        const l = setProps(old, pickKeys(ask, LINE_KEYS) as Partial<ServiceLine>);
        checkLine(l);
        doc = updateLine(doc, old.id, () => l);
        made = old.id;
        break;
      }
      case "remove_line":
        doc = removeLine(doc, line(ask.line).id);
        break;
    }
    doc = rememberIds(before, doc);
    const { view, terrain } = await buildIt(e, doc, heights);
    return done(doc, view, terrain, made);
  } finally {
    e.dispose();
  }
}

/** Purpose: where a track end asked by map position is; null for a station. */
function endLonLat(end: TrackEndAsk): LonLat | null {
  return "lonlat" in end ? end.lonlat : null;
}

/**
 * Purpose: the railway tool's checks of the saved railway, for an agent: the railway built with its terrain
 * heights, its findings and the service lines the timetables cannot run yet.
 * Output: null without a railway. Call with the rail engine loaded and the project's rail rules set.
 */
export async function railwayCheck(
  railway: Network | null,
  heights: (points: LonLat[]) => Promise<(number | null)[]>,
): Promise<Omit<RailEditDone, "doc" | "made"> | null> {
  if (!railway || railway.stations.length + railway.tracks.length === 0) return null;
  const e = await loadRailEngine();
  try {
    const { view, terrain } = await buildIt(e, railway, heights);
    const r = done(railway, view, terrain, null);
    return { summary: r.summary, findings: r.findings, line_problems: r.line_problems, terrain: r.terrain };
  } finally {
    e.dispose();
  }
}
