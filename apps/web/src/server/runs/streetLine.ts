/**
 * The street line tool as the page runs it, for the project runs bundle (apps/web/src/server/projectRuns.ts is its
 * entry): an agent's street line change, routed on the street tiles, with its night bands.
 */
import { type StageAsk, stageOf } from "../railStages";
import { type StreetLineVersion, streetStageResult } from "../streetStages";
import { scenarioView } from "../../features/scenarios/model";
import type { LonLat } from "../../features/railways/types";
import {
  newLineId,
  nextLineColor,
  type SavedPoint,
  type SavedStreetLine,
  type StreetLinesDoc,
  type UnroutedParts,
  unroutedParts,
} from "../../features/street-lines/saved";
import { loadWasmEngine } from "../../features/street-lines/engine";
import { DEFAULT_TIMING, fullTiming, type Timing } from "../../features/street-lines/modes";
import {
  type NightBand,
  type ShortTurn,
  timingBands,
  validNight,
  turnsOnNewPoints,
  validShortTurn,
} from "../../features/street-lines/serviceBands";
import { lineChecks, lineStats } from "../../features/street-lines/summary";
import { tileX, tileY } from "../../features/street-lines/tiles";
import type { LineView, Mode, PointKind } from "../../features/street-lines/types";
import { distanceM } from "../../map/geo";
import { type PreferencesDoc, streetRulesFrom } from "../../workspace/preferences";
import { type ProjectDocs, type StreetTileApi } from "./engines";

/** One point of a street line an agent places, in order. */
export interface StreetPointAsk {
  lonlat: LonLat;
  /** Absent: the first and last points are end stops, the others stops. */
  kind?: PointKind;
  name?: string | null;
}

/** A change to the project's street lines an agent asks for, as the street line tool makes it. */
export interface StreetLineAsk {
  action: "add" | "change" | "remove";
  /** The line to change or remove: its id, or its name when no other line has it. */
  line?: string;
  name?: string;
  mode?: Mode;
  /** #rrggbb; null: the mode's colour. */
  color?: string | null;
  /** Every point of the line in order; given, the line is routed again on the streets. */
  points?: StreetPointAsk[];
  headwayMin?: number;
  offPeakHeadwayMin?: number;
  firstMin?: number;
  lastMin?: number;
  /** The weekday service bands (evening, night, ...); [] removes them. */
  bands?: NightBand[];
  /** One weekday night band, as before lines had several: the bands become just this one; null removes them. */
  night?: NightBand | null;
  /** The short turns, by index into the line's points; [] removes them. */
  shortTurns?: ShortTurn[];
  /** The shared road depot: a depot's id or name, "auto" (the closest the vehicle fits) or "none". */
  depot?: string;
  /** The line's notes (reasoning, sources); "" removes them. */
  note?: string;
}

/** What a street line change gives: the whole new document to save, and the line as routed. */
export interface StreetLineDone {
  doc: StreetLinesDoc;
  /** The line added or changed; null for one removed. */
  line: {
    id: string;
    name: string;
    mode: Mode;
    points: number;
    stops: number;
    length_km: number;
    circuit_min: number;
    peak_headway_min: number;
    off_peak_headway_min: number;
    vehicles_in_peak: number;
    /** The project scenarios (stages) the line belongs to, when the agent worked in one or named them. */
    scenarios?: string[];
  } | null;
  /** The tool's checks of the route, worst first, as its Checks list shows them. */
  checks: { severity: string; text: string }[];
  /** What the route leaves out (no street found between two points); null when every part was found. */
  unrouted: UnroutedParts | null;
}

/** Most street tiles loaded to route one line an agent asks for. */
export const MAX_AGENT_LINE_TILES = 150;

/** Purpose: the street tiles round straight lines between a line's points, with the tiles next to them. */
export function tilesRound(points: readonly LonLat[]): [number, number][] {
  const keys = new Set<string>();
  const add = ([lon, lat]: LonLat) => {
    const [x, y] = [tileX(lon), tileY(lat)];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) keys.add(`${x + dx}/${y + dy}`);
  };
  points.forEach((c, i) => {
    add(c);
    const next = points[i + 1];
    if (!next) return;
    const steps = Math.ceil(distanceM(c, next) / 800);
    for (let k = 1; k < steps; k++)
      add([c[0] + ((next[0] - c[0]) * k) / steps, c[1] + ((next[1] - c[1]) * k) / steps]);
  });
  return [...keys].map((k) => k.split("/").map(Number) as [number, number]);
}

/** Purpose: a line's route on the streets, from an engine of its own with the tiles round its points loaded. */
export async function routeOnStreets(line: SavedStreetLine, api: StreetTileApi): Promise<LineView> {
  const tiles = tilesRound(line.points.map((p) => p.lonlat));
  if (tiles.length > MAX_AGENT_LINE_TILES)
    throw new Error(
      `the line spans ${tiles.length} street areas, more than the ${MAX_AGENT_LINE_TILES} one change may load; add it in shorter parts or draw it in the street line tool`,
    );
  const e = await loadWasmEngine();
  try {
    const xml: string[] = [];
    let next = 0;
    const worker = async () => {
      while (next < tiles.length) {
        const [x, y] = tiles[next++]!;
        xml.push(await api.streetTile(x, y));
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, tiles.length) }, worker));
    for (const t of xml) e.addOsm(t);
    e.rebuild();
    e.setSettings(line.profile, line.rules);
    let v = e.view();
    line.points.forEach((p, i) => {
      v = e.insertPoint(i, p.lonlat, p.kind);
      const id = v.points[i]?.id;
      if (id !== undefined && p.name) v = e.setName(id, p.name);
      if (id !== undefined && p.design && p.design !== "curbside") v = e.setDesign(id, p.design);
    });
    if (line.depot) v = e.setDepot(line.depot);
    return v;
  } finally {
    e.dispose();
  }
}

/**
 * Purpose: add, change or remove one of the project's street lines as the street line tool does, for an agent:
 * a new line takes its mode's vehicle profile and the project's street rules, its points are placed in order on
 * the streets round them and routed by the tool's own engine, and the result is the whole new document to save.
 * The line keeps no route fingerprint, so the street line tool works its route out again with the project's
 * street setups, junctions, delays, level crossings and depot when it is next opened (as for suggested lines).
 * Errors: a message for the agent when the line is not found, has fewer than two points or a value is wrong.
 */
export async function streetLineChange(
  docs: ProjectDocs,
  ask: StreetLineAsk & StageAsk,
  api: StreetTileApi,
): Promise<StreetLineDone & { versions?: StreetLineVersion[] }> {
  const { scenario, scenarios, ...change } = ask;
  if (!scenario && !scenarios) return streetLineChangeIn(docs, change, api);
  // In a stage, the tool works on the lines that scenario shows, and the change is merged into the whole drawing.
  const where = stageOf(docs.scenarios, { scenario, scenarios });
  const full = docs["street-lines"] ?? null;
  const start = where.stage && full ? scenarioView("street-lines", full, where.stage, where.base) : full;
  const done = await streetLineChangeIn({ ...docs, "street-lines": start }, change, api);
  const r = streetStageResult(
    full,
    start,
    { doc: done.doc, lineId: done.line?.id ?? null },
    where,
    change.action === "remove" ? undefined : scenarios,
  );
  return {
    ...done,
    doc: r.doc as unknown as StreetLinesDoc,
    line:
      done.line && r.lineId ? { ...done.line, id: r.lineId, scenarios: r.lineScenarios ?? [] } : done.line,
    ...(r.versions ? { versions: r.versions } : {}),
  };
}

/** Purpose: `streetLineChange` on the drawing given, without scenarios. */
export async function streetLineChangeIn(
  docs: ProjectDocs,
  ask: StreetLineAsk,
  api: StreetTileApi,
): Promise<StreetLineDone> {
  const doc = structuredClone((docs["street-lines"] as StreetLinesDoc | undefined) ?? { lines: [] });
  doc.lines ??= [];
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const find = (): number => {
    const key = ask.line?.trim();
    if (!key) throw new Error("say which line: its id or its name");
    const byId = doc.lines.findIndex((l) => l.id === key);
    if (byId >= 0) return byId;
    const named = doc.lines.flatMap((l, i) => (l.name.trim().toLowerCase() === key.toLowerCase() ? [i] : []));
    if (named.length === 1) return named[0]!;
    const list = doc.lines.map((l) => `${l.name} (${l.id ?? "no id"})`).join(", ") || "none";
    throw new Error(
      named.length > 1
        ? `${named.length} street lines are called "${key}"; give the id. Lines: ${list}`
        : `the project has no street line "${key}"; its street lines are: ${list}`,
    );
  };
  if (ask.action === "remove") {
    doc.lines.splice(find(), 1);
    return { doc, line: null, checks: [], unrouted: null };
  }
  if (ask.color && !/^#[0-9a-fA-F]{6}$/.test(ask.color))
    throw new Error("color is #rrggbb, for example #1d4ed8");
  const points = ask.points?.map((p, i, all): SavedPoint => ({
    lonlat: p.lonlat,
    kind: p.kind ?? (i === 0 || i === all.length - 1 ? "end_stop" : "stop"),
    name: p.name?.trim() || null,
  }));
  if (points && points.length < 2) throw new Error("a street line needs at least two points");
  const e = await loadWasmEngine();
  const defaults = { profile: (m: Mode) => e.defaultProfile(m), rules: e.defaultRules() };
  e.dispose();
  const rules = { ...defaults.rules, ...streetRulesFrom(prefs) };
  let line: SavedStreetLine;
  // Only a line whose points or vehicle changed is routed again: a new name, colour or timetable keeps the
  // route the street line tool worked out with everything round it.
  let reroute = true;
  // Short turns dropped because their stops are no longer on the line, told to the agent with the checks.
  let droppedTurns = 0;
  if (ask.action === "add") {
    if (!points) throw new Error("a new street line needs its points");
    const mode = ask.mode ?? "bus";
    const headwayMin = ask.headwayMin ?? DEFAULT_TIMING.headwayMin;
    line = {
      id: newLineId(),
      name: ask.name?.trim() || `Line ${doc.lines.length + 1}`,
      ...(ask.note?.trim() ? { note: ask.note.trim() } : {}),
      ...(ask.color !== undefined
        ? { color: ask.color }
        : { color: nextLineColor(doc.lines.map((l) => l.color)) }),
      profile: defaults.profile(mode),
      vehicle: null,
      rules,
      timing: {
        ...DEFAULT_TIMING,
        headwayMin,
        offPeakHeadwayMin: ask.offPeakHeadwayMin ?? headwayMin * 2,
        ...(ask.firstMin !== undefined ? { firstMin: ask.firstMin } : {}),
        ...(ask.lastMin !== undefined ? { lastMin: ask.lastMin } : {}),
        ...bandsOf(ask, points),
      },
      points,
      depot: null,
      depotAuto: true,
      depotStops: {},
      view: NO_LINE_ROUTE,
    };
    doc.lines.push(line);
  } else {
    const at = find();
    const old = doc.lines[at]!;
    const timing = fullTiming(old.timing);
    reroute =
      !!points || (ask.mode !== undefined && ask.mode !== old.profile.mode) || !old.view.points.length;
    line = {
      ...old,
      ...(ask.name?.trim() ? { name: ask.name.trim() } : {}),
      ...(ask.color !== undefined ? { color: ask.color } : {}),
      ...(ask.mode !== undefined && ask.mode !== old.profile.mode
        ? { profile: defaults.profile(ask.mode), vehicle: null }
        : {}),
      timing: {
        ...timing,
        ...(ask.headwayMin !== undefined ? { headwayMin: ask.headwayMin } : {}),
        ...(ask.offPeakHeadwayMin !== undefined ? { offPeakHeadwayMin: ask.offPeakHeadwayMin } : {}),
        ...(ask.firstMin !== undefined ? { firstMin: ask.firstMin } : {}),
        ...(ask.lastMin !== undefined ? { lastMin: ask.lastMin } : {}),
      },
      ...(points ? { points, depotStops: {} } : {}),
    };
    // Short turns name their stops by position: with new points and no new short turns, each keeps its own two
    // stops, or is dropped when one of them is gone.
    if (points && ask.shortTurns === undefined && line.timing.shortTurns?.length) {
      const kept = turnsOnNewPoints(old.points, points, line.timing.shortTurns);
      droppedTurns = line.timing.shortTurns.length - kept.length;
      line.timing = { ...line.timing, shortTurns: kept };
      if (!kept.length) delete line.timing.shortTurns;
    }
    line.timing = withBands(line.timing, ask, line.points);
    if (ask.note !== undefined) {
      if (ask.note.trim()) line.note = ask.note.trim();
      else delete line.note;
    }
    if (reroute) delete line.routedWith;
    doc.lines[at] = line;
  }
  if (ask.depot !== undefined) {
    const depots = (docs.depots as { depots?: { id: string; name: string }[] } | null)?.depots ?? [];
    const key = ask.depot.trim();
    if (key === "auto") line.depotAuto = true;
    else if (key === "none") Object.assign(line, { depot: null, depotId: null, depotAuto: false });
    else {
      const named = depots.filter((d) => d.id === key || d.name.trim().toLowerCase() === key.toLowerCase());
      if (named.length !== 1)
        throw new Error(
          `${named.length ? "several" : "no"} depots match "${key}"; the project's depots: ${depots.map((d) => `${d.id} (${d.name})`).join(", ") || "none"}`,
        );
      Object.assign(line, { depot: null, depotId: named[0]!.id, depotAuto: false });
    }
    // The depot runs are worked out again when the line is next opened.
    delete line.routedWith;
  }
  if (reroute) {
    line.view = await routeOnStreets(line, api);
    delete line.routedWith;
    // Measured to the old route's end stops: the depot step estimates until the line is next opened.
    delete line.deadRuns;
  }
  const t = fullTiming(line.timing);
  const s = lineStats(line.view, t);
  return {
    doc,
    line: {
      id: line.id!,
      name: line.name,
      mode: line.profile.mode,
      points: line.points.length,
      stops: line.points.filter((p) => p.kind !== "via").length,
      length_km: Math.round(line.view.length_m / 10) / 100,
      circuit_min: Math.round(s.cycleMin * 10) / 10,
      peak_headway_min: t.headwayMin,
      off_peak_headway_min: t.offPeakHeadwayMin,
      ...(timingBands(t).length
        ? {
            bands: timingBands(t).map((b) => ({
              from_min: b.fromMin,
              to_min: b.toMin,
              headway_min: b.headwayMin,
            })),
          }
        : {}),
      ...(t.shortTurns?.length ? { short_turns: t.shortTurns.map(turnOut) } : {}),
      vehicles_in_peak: s.vehicles,
    },
    checks: [
      ...(droppedTurns
        ? [
            {
              severity: "warning",
              text: `${droppedTurns} short turn(s) removed: a stop they turned at is no longer on the line, or the two stops changed order; set short_turns again`,
            },
          ]
        : []),
      ...lineChecks(line.view).map((c) => ({ severity: c.sev, text: c.text })),
    ],
    unrouted: unroutedParts(line.view),
  };
}

/** Purpose: the bands a street line change asks for: its `bands`, else its one `night` band ([] for null). */
export function askedBands(ask: StreetLineAsk): NightBand[] | undefined {
  if (ask.bands) return ask.bands;
  if (ask.night === undefined) return undefined;
  return ask.night ? [ask.night] : [];
}

/**
 * Purpose: a street line change's service bands and short turns, checked against the line's points.
 * Errors: a message for the agent when a band's times or headway, or a short turn's stops or trips, are wrong.
 */
export function bandsOf(
  ask: StreetLineAsk,
  points: readonly { kind?: string }[],
): Partial<Pick<Timing, "bands" | "shortTurns">> {
  const out: Partial<Pick<Timing, "bands" | "shortTurns">> = {};
  const bands = askedBands(ask);
  if (bands?.length) {
    if (!bands.every((b) => validNight(b)))
      throw new Error(
        "bands: from_min and to_min are minutes after midnight (0 to 1439, not equal), headway_min at least 1",
      );
    out.bands = bands;
  }
  if (ask.shortTurns?.length) {
    const stops = points.map((p) => (p.kind ?? "stop") !== "via");
    for (const s of ask.shortTurns)
      if (!validShortTurn(s, stops))
        throw new Error(
          "short_turns: turn_at and back_from are indexes of stops in the line's points (not via points), with every 2, 3 or 4, a share above 0 and at most 1, or a window that ends after it starts",
        );
    out.shortTurns = ask.shortTurns;
  }
  return out;
}

/** Purpose: a line's timing with a change's service bands and short turns ([] removes them). */
export function withBands(timing: Timing, ask: StreetLineAsk, points: readonly { kind?: string }[]): Timing {
  const next = { ...timing, ...bandsOf(ask, points) };
  const bands = askedBands(ask);
  // The old single night band gives way to the list once bands are set.
  if (bands) delete next.night;
  if (bands && !bands.length) delete next.bands;
  if (ask.shortTurns && !ask.shortTurns.length) delete next.shortTurns;
  return next;
}

/** Purpose: a short turn as the agents' tools give it. */
export function turnOut(s: ShortTurn) {
  return {
    turn_at: s.turnAt,
    back_from: s.backFrom,
    ...("every" in s.trips
      ? { every: s.trips.every }
      : "share" in s.trips
        ? { share: s.trips.share }
        : { window_from_min: s.trips.fromMin, window_to_min: s.trips.toMin }),
  };
}

/** A street line not routed yet. */
export const NO_LINE_ROUTE: LineView = {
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
