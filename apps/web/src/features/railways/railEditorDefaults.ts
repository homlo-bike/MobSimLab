/**
 * The railway editor's fixed values and plain helpers: the hint of each tool, the settings new tracks, stations and
 * switches start with, the tool kept in hand across undo, and the view a quick build shows.
 */
import type { MessageKey } from "../../i18n/messages";
import type { ServiceCalendar } from "../../workspace/calendar";
import type { StreetSetup } from "../street-setup/types";
import type { NewStationOpts, NewSwitchOpts, NewTrackOpts, RailTool } from "./RailPanel";
import type { LonLat, Network, RailMode, RailView, Track } from "./types";

export const HINTS: Record<RailTool, MessageKey> = {
  select: "rail.hint.select",
  station: "rail.hint.station",
  track: "rail.hint.track",
  turnout: "rail.hint.turnout",
  crossover: "rail.hint.crossover",
  signal: "rail.hint.signal",
  split: "layout.rail.hint.split",
  takeover: "rail.hint.takeover",
  changeover: "rail.hint.changeover",
  line: "rail.hint.line",
};

export const NO_STOPS: readonly LonLat[] = [];
export const NO_SETUPS: readonly StreetSetup[] = [];

/** Purpose: what a publication depends on: the drawing without its view-only parts. */
export const publishKey = (d: Network) => JSON.stringify(d);

/** The objects of the railway tool a comment chosen in the console can bring up. */
export const RAIL_FOCUS = ["station", "track", "switch", "signal", "service-line"] as const;

/** The default calendar (its day types' usual peaks). */
export const NO_CALENDAR: ServiceCalendar = {};

/**
 * The tool in hand of each open drawing (by `optsKey`). Undo and redo open the editor again from the drawing as
 * it was; the new editor takes the tool up from here and leaves the map where it is, instead of starting with
 * the Station tool and the map on the whole drawing (Syria test run, B039). An entry lasts while an editor of
 * that drawing is open, so opening the tool afresh starts as before.
 */
export const inHand = new Map<string, { tool: RailTool; open: number; mode?: RailMode }>();

/**
 * Purpose: the drawing with `mode` as the mode for new stations and tracks. What is already drawn keeps its
 * railway system: elements that followed the old network mode get it as their own.
 * Inputs: the drawing, the mode, and the engine's view when there is one (the mode each element was built in).
 */
export function withNewMode(doc: Network, mode: RailMode, view?: RailView | null): Network {
  const tm = new Map(view?.tracks.map((t) => [t.id, t.mode]));
  const sm = new Map(view?.stations.map((st) => [st.id, st.mode]));
  const pin = (own: RailMode | null | undefined, built: RailMode | undefined) => {
    const m = own ?? built ?? doc.mode;
    return m === mode ? null : m;
  };
  return {
    ...doc,
    mode,
    params: null,
    train_length_m: null,
    stations: doc.stations.map((st) => ({ ...st, mode: pin(st.mode, sm.get(st.id)) })),
    tracks: doc.tracks.map((t) => ({ ...t, mode: pin(t.mode, tm.get(t.id)) })),
  };
}

/** Purpose: the options for new tracks in a drawing nothing is remembered for: electrified like its last track. */
export function likeLastTrack(doc: Network | null): NewTrackOpts {
  const last = doc?.tracks.reduce<Track | null>((a, t) => (!a || t.id > a.id ? t : a), null);
  return last ? { ...NEW_TRACK, power: last.power } : NEW_TRACK;
}

export const NEW_TRACK: NewTrackOpts = { tracks: 2, level: "street", power: "auto", use: "running" };
export const NEW_STATION: NewStationOpts = { level: "street", sides: 0, islands: 1 };
// One turnout by default, also on double track: the double junction is a tick away (Damascus test: the first
// click on a double track gave a double junction where a siding was wanted).
export const NEW_SWITCH: NewSwitchOpts = { junction: false, scissors: false, element: null };

/**
 * Purpose: a quick build's view (geometry only) with the checks of the last full build: its issues and their
 * counts, signals, level crossings, street running and joins to existing railways, so they do not drop out and
 * come back with every drag step. Inputs: the quick view and the last full one (null: none yet). Output: the view.
 */
export function withChecksOf(v: RailView, full: RailView | null): RailView {
  if (!full) return v;
  return {
    ...v,
    issues: full.issues,
    counts: { ...v.counts, errors: full.counts.errors, warnings: full.counts.warnings },
    signals: full.signals,
    level_crossings: full.level_crossings,
    street_running: full.street_running,
    existing_joins: full.existing_joins,
  };
}
