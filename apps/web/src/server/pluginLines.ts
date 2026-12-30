/**
 * The Create tab's plugin line tools for an agent: the cable car (straight spans kit) and ferry (water route
 * kit) lines a project keeps in its "plugin-lines" drawing, read, drawn, changed and removed as the editors do,
 * with the same kit checks, terrain, buildings, water and depths; and the service zone kit's estimate and
 * simulated day, which the page keeps on the device and so are worked out here without being saved.
 */
import { tNow } from "../i18n/i18n";
import { dispatchRules, zoneSystem } from "../kits/engine";
import { sharedStop } from "../kits/LinePicker";
import {
  type SpanDoc,
  type SpanDocStation,
  spanSaved,
  spanSystemOf,
  type WaterDoc,
  waterSaved,
  waterSettingsOf,
  withTerrain,
} from "../kits/lineSave";
import { newToolLineKey, type PluginLinesDoc, type SavedPluginLine, toolLineKeys } from "../kits/saved";
import type {
  DispatchResult,
  DispatchRules,
  Issue,
  LonLat,
  Pier,
  SpanLine,
  SpanView,
  SpeedZone,
  StationKind,
  Surroundings,
  TowerInput,
  WaterCall,
  WaterLine,
  WaterView,
  ZoneInput,
  ZoneView,
} from "../kits/types";
import { depthKey, surroundingsBox } from "../kits/waterSurroundings";
import { catalogueVessel } from "../kits/vesselCatalogue";
import { catalogueCabin } from "../kits/cabinCatalogue";
import type { WaterBox } from "../features/schematic/water";
import { findMode, type PluginMode, type PluginTool } from "../plugins/registry";
import type { TerrainProfiles } from "../terrain/terrain";

/** Most stations of a cable car line and piers of a ferry line one change may give. */
export const MAX_LINE_STOPS = 100;
/** Most points of a service zone's outline, a ferry call's via points or a speed zone's outline. */
export const MAX_RING_POINTS = 500;
/** Rounds of depth look-ups a ferry line is built with (the kit may ask for new points once it has depths). */
const DEPTH_ROUNDS = 3;

const SPAN_COLOR = "#7c3aed";
const WATER_COLOR = "#0e7490";

export interface PluginLineFns {
  /** The mode kits, answering at once. */
  kits: {
    buildSpanLine(line: SpanLine): SpanView;
    buildWaterLine(line: WaterLine): WaterView;
    estimateZone(zone: ZoneInput): ZoneView;
    simulateZone(day: { zone: ZoneInput; rules: DispatchRules }): DispatchResult;
  };
  /** The plugin tools the project has on. */
  tools: readonly PluginTool[];
  /** The plugin's parameter values for a mode and context, with the project's own on top. */
  values(mode: string, context: string): Record<string, number>;
  /** Terrain profiles of a cable car's sections, with the buildings they pass over. */
  profiles(lines: LonLat[][]): Promise<TerrainProfiles>;
  /** OpenStreetMap water, bridges and locks of a box. */
  surroundings(box: WaterBox): Promise<Omit<Surroundings, "depths">>;
  /** GEBCO depths at points. */
  depths(points: LonLat[]): Promise<(number | null)[]>;
}

export interface StationAsk {
  name?: string;
  lonlat: LonLat;
  kind?: "intermediate" | "angle";
  boarding?: boolean;
  /** Height the planner types over the terrain's, m; null or absent: from the terrain. */
  elevation_m?: number | null;
}

export interface PierAsk {
  name?: string;
  lonlat: LonLat;
  berths?: number;
  gangways?: number;
}

export type PluginLinesAsk =
  | { action: "read"; line?: string }
  | {
      action: "set_cable_car";
      tool: string;
      /** The line's key; absent: the tool's first line; "new": a new line of the tool. */
      line?: string;
      name?: string;
      mode?: string;
      system?: string;
      /** The stations in order (replacing the line's); the towers of moved sections go automatic. */
      stations?: StationAsk[];
      /** Per section: null for automatic towers, else the towers at metres from the section's start. */
      towers?: (TowerInput[] | null)[];
      line_speed_ms?: number | null;
      cabin_interval_s?: number | null;
      max_span_m?: number | null;
      terrain?: boolean;
    }
  | {
      action: "set_ferry";
      tool: string;
      line?: string;
      name?: string;
      mode?: string;
      vessel?: string;
      /** The piers (replacing the line's). Without `calls`, the line calls at them in order. */
      piers?: PierAsk[];
      /** The calls in order: pier index and the points the route passes on the way there. */
      calls?: { pier: number; via?: LonLat[] }[];
      speed_zones?: { name?: string; ring: LonLat[]; max_kn: number }[];
      headway_min?: number;
      layover_s?: number | null;
      pax_per_call?: number | null;
      speed_kn?: number | null;
    }
  | { action: "remove"; line: string }
  | {
      action: "zone";
      tool: string;
      mode?: string;
      ring: LonLat[];
      requests_per_hour: number;
      fleet: number;
      /** Service hours, HH:MM. */
      from: string;
      to: string;
      simulate?: boolean;
    };

/** A kit finding as an agent reads it. */
interface Finding {
  level: Issue["level"];
  code: string;
  text: string;
  station?: number;
  section?: number;
  parameter?: string;
}

const findings = (issues: readonly Issue[]): Finding[] =>
  issues.map((i) => ({
    level: i.level,
    code: i.code,
    text: i.message,
    ...(i.station !== undefined ? { station: i.station } : {}),
    ...(i.section !== undefined ? { section: i.section } : {}),
    ...(i.parameter ? { parameter: i.parameter } : {}),
  }));

export interface PluginLinesDone {
  /** The drawing to save, or null when nothing changed. */
  doc: PluginLinesDoc | null;
  /** The plugin tools the project has on, with their modes. */
  tools?: unknown[];
  lines?: unknown[];
  line?: unknown;
  zone?: unknown;
  removed?: string;
  notes: string[];
}

class PluginLineError extends Error {}
const fail = (m: string): never => {
  throw new PluginLineError(m);
};

const finite = (v: unknown, what: string, lo: number, hi: number): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi)
    fail(`${what} must be a number from ${lo} to ${hi}`);
  return v as number;
};

const lonlat = (p: unknown, what: string): LonLat => {
  if (!Array.isArray(p) || p.length !== 2) fail(`${what} must be [longitude, latitude]`);
  const [lon, lat] = p as unknown[];
  return [finite(lon, `${what} longitude`, -180, 180), finite(lat, `${what} latitude`, -90, 90)];
};

/** Purpose: the tool an ask names, of the kit it needs. */
function toolOf(fns: PluginLineFns, id: string, kit: PluginTool["kit"]): PluginTool {
  const tool = fns.tools.find((t) => t.id === id);
  if (!tool) {
    const of = fns.tools.filter((t) => t.kit === kit).map((t) => t.id);
    return fail(
      `the project has no plugin tool "${id}"` +
        (of.length ? ` (tools of this kind: ${of.join(", ")})` : " of this kind; turn its plugin on first"),
    );
  }
  if (tool.kit !== kit) fail(`the tool "${id}" draws with the ${tool.kit} kit, not this one`);
  return tool;
}

/** Purpose: the mode an ask names (or the line's, or the tool's first), checked against the tool. */
function modeOf(tool: PluginTool, id: string | undefined): PluginMode {
  const want = id ?? tool.modes[0] ?? "";
  if (!tool.modes.includes(want)) fail(`the tool "${tool.id}" draws ${tool.modes.join(", ")}, not "${want}"`);
  const found = findMode(want);
  if (!found) return fail(`the mode "${want}" is not in the project's plugins`);
  return found.mode;
}

/** Purpose: a system or vessel type of a mode, checked against the mode's choices. */
function contextOf(mode: PluginMode, want: string | undefined, current: string | undefined, what: string) {
  const choices = mode.contexts ?? [];
  const pick =
    want ?? (current && choices.includes(current) ? current : (mode.defaultContext ?? current ?? ""));
  if (choices.length && !choices.includes(pick))
    fail(`the ${what} of ${mode.id} must be one of ${choices.join(", ")}`);
  return pick;
}

/** Purpose: the key of the line an ask changes, and whether it is new. */
function lineKeyOf(tools: Record<string, SavedPluginLine>, tool: PluginTool, line: string | undefined) {
  const keys = toolLineKeys(tools, tool.id);
  if (line === "new") return { key: newToolLineKey(tools, tool.id), fresh: true, count: keys.length };
  if (line === undefined) return { key: keys[0] ?? tool.id, fresh: !keys.length, count: keys.length };
  if (!keys.includes(line))
    fail(
      `the tool "${tool.id}" has no line "${line}"` +
        (keys.length ? ` (its lines: ${keys.join(", ")})` : "") +
        '; give "new" for a new line',
    );
  return { key: line, fresh: false, count: keys.length };
}

/**
 * Purpose: a rebuilt line with the scenarios the saved one belongs to: without them a line of another scenario
 * would move to the base scenario. Only the line's Scenarios setting changes them.
 */
function inSameScenarios(old: SavedPluginLine | undefined, line: SavedPluginLine): SavedPluginLine {
  const { scenarios } = (old ?? {}) as { scenarios?: string[] };
  return scenarios ? ({ ...line, scenarios } as SavedPluginLine) : line;
}

/** Purpose: the stops of the tool's other lines, which a new stop within SHARED_STOP_M becomes. */
function otherStops(tools: Record<string, SavedPluginLine>, tool: PluginTool, key: string) {
  return toolLineKeys(tools, tool.id)
    .filter((k) => k !== key)
    .flatMap((k) => {
      const d = tools[k]?.doc as
        { piers?: Pier[]; stations?: { name: string; lonlat: LonLat }[] } | undefined;
      return [...(d?.piers ?? []), ...(d?.stations ?? [])];
    });
}

/** Purpose: a cable car line built as the editor builds it: flat first, then over the terrain and buildings. */
async function buildSpan(doc: SpanDoc, fns: PluginLineFns, notes: string[]) {
  const found = findMode(doc.mode);
  const system = spanSystemOf(doc, fns.values(doc.mode, doc.system), found?.mode);
  const flat = fns.kits.buildSpanLine({ stations: doc.stations, system, towers: doc.towers });
  let terrain: "used" | "off" | "failed" = doc.terrain === false ? "off" : "used";
  let view = flat;
  let stations: SpanDocStation[] = doc.stations;
  if (terrain === "used" && doc.stations.length >= 2) {
    const coords = doc.stations.map((s) => s.lonlat);
    try {
      const profiles = await fns.profiles(coords.slice(1).map((c, i) => [coords[i]!, c]));
      const lengths = flat.sections.map((x) => x.length_m);
      const placed = withTerrain(doc.stations, profiles, lengths);
      stations = placed.stations;
      view = fns.kits.buildSpanLine({ stations, system, towers: doc.towers, ground: placed.ground });
    } catch (e) {
      terrain = "failed";
      notes.push(
        `terrain and buildings could not be read (${e instanceof Error ? e.message : String(e)}); the line is checked with the stations' typed heights only, as the page does then`,
      );
    }
  }
  return { view, system, terrain, heights: stations.map((s) => s.elevation_m) };
}

/** Purpose: a ferry line built as the editor builds it: with the water around it, then the depths it asks for. */
async function buildWater(doc: WaterDoc, fns: PluginLineFns, notes: string[]) {
  const { vessel, layover, pax } = waterSettingsOf(doc, fns.values(doc.mode, doc.vessel));
  const area =
    doc.calls.length >= 2
      ? surroundingsBox([...doc.piers.map((p) => p.lonlat), ...doc.calls.flatMap((c) => c.via)])
      : null;
  let around: Omit<Surroundings, "depths"> | null = null;
  if (area)
    around = await fns.surroundings(area.box).catch((e: unknown) => {
      notes.push(
        `OpenStreetMap water, bridges and locks could not be read (${e instanceof Error ? e.message : String(e)}); the route checks that need them were left out, as on the page`,
      );
      return null;
    });
  const depths = new Map<string, { lonlat: LonLat; depth_m: number | null }>();
  const build = () =>
    fns.kits.buildWaterLine({
      piers: doc.piers,
      calls: doc.calls,
      vessel,
      headway_s: doc.headwayMin * 60,
      layover_s: layover,
      pax_per_call: pax,
      speed_zones: doc.zones,
      surroundings: around ? { ...around, depths: [...depths.values()] } : null,
    });
  let view = build();
  let depthsFailed = false;
  for (let round = 0; round < DEPTH_ROUNDS && !depthsFailed; round++) {
    const missing = view.depth_points.map((p) => p.lonlat).filter((p) => !depths.has(depthKey(p)));
    if (!missing.length) break;
    const got = await fns.depths(missing).catch((e: unknown) => {
      depthsFailed = true;
      notes.push(
        `water depths could not be read (${e instanceof Error ? e.message : String(e)}); the depth check was left out, as on the page`,
      );
      return [] as (number | null)[];
    });
    missing.forEach((p, i) => depths.set(depthKey(p), { lonlat: p, depth_m: got[i] ?? null }));
    view = build();
  }
  return { view, vessel, layover, pax, surroundings: around ? "used" : area ? "failed" : "none" };
}

/** Purpose: a cable car line as an agent reads it. */
function spanOut(key: string, tool: string, doc: SpanDoc, built: Awaited<ReturnType<typeof buildSpan>>) {
  const { view, system } = built;
  return {
    line: key,
    tool,
    kit: "straight-spans",
    name: doc.name,
    mode: doc.mode,
    system: doc.system,
    catalogue_cabin: catalogueCabin(doc.cabinId, doc.system)?.name ?? null,
    terrain: built.terrain,
    stations: doc.stations.map((s, i) => ({
      name: s.name,
      lonlat: s.lonlat,
      kind: i === 0 || i === doc.stations.length - 1 ? "terminal" : s.kind,
      boarding: s.boarding,
      elevation_m: built.heights[i],
      elevation_typed: !!s.elevation_typed,
      at_m: view.stations[i]?.at_m,
      deflection_deg: view.stations[i]?.deflection_deg,
    })),
    sections: view.sections.map((x, i) => ({
      length_m: x.length_m,
      towers: x.towers.map((t) => ({ at_m: t.at_m, lonlat: t.lonlat, height_m: t.height_m, auto: t.auto })),
      longest_span_m: Math.max(0, ...x.spans_m),
      min_clearance_m: x.min_clearance_m,
      towers_set_by_planner: doc.towers[i] !== null && doc.towers[i] !== undefined,
    })),
    settings: {
      line_speed_ms: system.line_speed_ms,
      cabin_interval_s: system.cabin_interval_s,
      max_span_m: system.max_span_m,
      operation: system.operation,
      set_by_planner: {
        line_speed_ms: doc.lineSpeed,
        cabin_interval_s: doc.interval,
        max_span_m: doc.maxSpan ?? null,
      },
    },
    length_m: view.length_m,
    trip_time_s: view.trip_time_s,
    headway_s: view.headway_s,
    capacity_pphpd: view.capacity_pphpd,
    cabins: view.cabins,
    tower_count: view.tower_count,
    findings: findings(view.issues),
  };
}

/** Purpose: a ferry line as an agent reads it. */
function waterOut(key: string, tool: string, doc: WaterDoc, built: Awaited<ReturnType<typeof buildWater>>) {
  const { view } = built;
  return {
    line: key,
    tool,
    kit: "water-route",
    name: doc.name,
    mode: doc.mode,
    vessel: doc.vessel,
    catalogue_vessel: catalogueVessel(doc.vesselId, doc.vessel)?.name ?? null,
    piers: doc.piers,
    calls: doc.calls,
    speed_zones: doc.zones,
    settings: {
      headway_min: doc.headwayMin,
      service_speed_kn: built.vessel.service_speed_kn,
      layover_s: built.layover,
      pax_per_call: built.pax,
      capacity: built.vessel.capacity,
      set_by_planner: { speed_kn: doc.speedKn, layover_s: doc.layoverS, pax_per_call: doc.paxPerCall },
    },
    route_checks: built.surroundings,
    legs: view.legs.map((l) => ({ length_m: l.length_m, time_s: l.time_s, slow_m: l.slow_m })),
    length_m: view.length_m,
    trip_time_s: view.trip_time_s,
    cycle_s: view.cycle_s,
    vessels: view.vessels,
    capacity_pphpd: view.capacity_pphpd,
    berths: view.berths,
    findings: findings(view.issues),
  };
}

/** Purpose: the stations of an ask, as the editor places them (onto a station of another line within reach). */
function stationsOf(asked: StationAsk[], others: { name: string; lonlat: LonLat }[]): SpanDocStation[] {
  if (asked.length > MAX_LINE_STOPS) fail(`a line has at most ${MAX_LINE_STOPS} stations`);
  return asked.map((s, i) => {
    const at = lonlat(s.lonlat, `station ${i + 1}`);
    const shared = sharedStop(at, others);
    if (s.kind !== undefined && s.kind !== "intermediate" && s.kind !== "angle")
      fail('a station\'s kind is "intermediate" or "angle" (the ends are terminals)');
    const typed = s.elevation_m !== undefined && s.elevation_m !== null;
    return {
      name: s.name ?? shared?.name ?? tNow("cable.station", { n: i + 1 }),
      lonlat: shared ? shared.lonlat : at,
      kind: (s.kind ?? "intermediate") as StationKind,
      boarding: s.boarding ?? false,
      elevation_m: typed ? finite(s.elevation_m, `station ${i + 1} height`, -500, 9000) : 0,
      ...(typed ? { elevation_typed: true } : {}),
    };
  });
}

/** Purpose: the towers of a section as the planner sets them. */
function towersOf(asked: (TowerInput[] | null)[], sections: number): (TowerInput[] | null)[] {
  if (asked.length !== sections) fail(`give the towers of all ${sections} sections (null for automatic)`);
  return asked.map((t, i) =>
    t === null
      ? null
      : t.map((x, k) => ({
          at_m: finite(x.at_m, `section ${i + 1} tower ${k + 1} position`, 0, 100_000),
          ...(x.height_m !== undefined && x.height_m !== null
            ? { height_m: finite(x.height_m, `section ${i + 1} tower ${k + 1} height`, 1, 300) }
            : {}),
        })),
  );
}

/** Purpose: an optional planner's value: the line's, a new one, or back to the parameter (null). */
const override = (
  v: number | null | undefined,
  cur: number | null | undefined,
  what: string,
  lo: number,
  hi: number,
) => (v === undefined ? (cur ?? null) : v === null ? null : finite(v, what, lo, hi));

/** Purpose: seconds after midnight of HH:MM. */
function seconds(hhmm: string, what: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m || Number(m[1]) > 24 || Number(m[2]) > 59) fail(`${what} must be HH:MM`);
  return Number(m![1]) * 3600 + Number(m![2]) * 60;
}

/**
 * Purpose: read the project's cable car and ferry lines, draw or change one, remove one, or estimate a service
 * zone, as the Create tab's plugin tools do. Inputs: the saved "plugin-lines" drawing, the ask, the kits and data.
 * Output: the drawing to save (null when nothing is saved) and what an agent reads. Throws with a message for
 * the agent when the ask does not fit the tools.
 */
export async function pluginLineChange(
  saved: PluginLinesDoc | null,
  ask: PluginLinesAsk,
  fns: PluginLineFns,
): Promise<PluginLinesDone> {
  const all = { ...(saved?.tools ?? {}) };
  const notes: string[] = [];
  const toolOfKey = (k: string) =>
    fns.tools.find((t) => t.kit !== "service-zone" && toolLineKeys(all, t.id).includes(k)) ?? null;

  if (ask.action === "read") {
    const keys = ask.line !== undefined ? [ask.line] : Object.keys(all);
    const lines: unknown[] = [];
    for (const k of keys) {
      const tool = toolOfKey(k);
      const line = all[k];
      if (!tool || !line) {
        if (ask.line !== undefined) fail(`the project has no line "${k}" of a plugin tool that is on`);
        continue;
      }
      if (line.kit === "straight-spans") {
        const doc = line.doc as SpanDoc;
        lines.push(spanOut(k, tool.id, doc, await buildSpan(doc, fns, notes)));
      } else {
        const doc = line.doc as WaterDoc;
        lines.push(waterOut(k, tool.id, doc, await buildWater(doc, fns, notes)));
      }
    }
    return {
      doc: null,
      tools: fns.tools.map((t) => ({
        tool: t.id,
        label: t.label,
        kit: t.kit,
        lines: t.kit === "service-zone" ? undefined : toolLineKeys(all, t.id),
        modes: t.modes.map((id) => {
          const m = findMode(id)?.mode;
          return {
            mode: id,
            label: m?.label,
            choices: m?.contexts ?? [],
            default: m?.defaultContext ?? null,
          };
        }),
      })),
      lines,
      notes,
    };
  }

  if (ask.action === "remove") {
    const tool = toolOfKey(ask.line);
    if (!tool || !all[ask.line])
      return fail(`the project has no line "${ask.line}" of a plugin tool that is on`);
    delete all[ask.line];
    return { doc: { tools: all }, removed: ask.line, notes };
  }

  if (ask.action === "zone") {
    const tool = toolOf(fns, ask.tool, "service-zone");
    const mode = modeOf(tool, ask.mode);
    if (!Array.isArray(ask.ring) || ask.ring.length < 3 || ask.ring.length > MAX_RING_POINTS)
      fail(`the zone's outline needs 3 to ${MAX_RING_POINTS} points`);
    const ring = ask.ring.map((p, i) => lonlat(p, `outline point ${i + 1}`));
    const prefix = mode.parameterPrefix ?? "drt";
    const values = fns.values(mode.id, "*");
    const zone = {
      ring,
      requests_per_hour: finite(ask.requests_per_hour, "requests_per_hour", 0, 100_000),
      fleet: Math.round(finite(ask.fleet, "fleet", 0, 10_000)),
      start_s: seconds(ask.from, "from"),
      end_s: seconds(ask.to, "to"),
      system: zoneSystem(values, prefix),
      parameter_prefix: prefix,
    };
    const view = fns.kits.estimateZone(zone);
    const day = ask.simulate ? fns.kits.simulateZone({ zone, rules: dispatchRules(values, prefix) }) : null;
    notes.push(
      "the page keeps a service zone on the device that drew it, not with the project, so this estimate is not saved",
    );
    const { issues, ...estimate } = view;
    return {
      doc: null,
      zone: {
        tool: tool.id,
        mode: mode.id,
        estimate,
        findings: findings(issues),
        ...(day ? { simulated_day: day } : {}),
      },
      notes,
    };
  }

  if (ask.action === "set_cable_car") {
    const tool = toolOf(fns, ask.tool, "straight-spans");
    const { key, fresh, count } = lineKeyOf(all, tool, ask.line);
    const cur = (fresh ? null : (all[key]?.doc as SpanDoc | undefined)) ?? null;
    const mode = modeOf(tool, ask.mode ?? cur?.mode);
    let stations = cur?.stations ?? [];
    let towers = cur?.towers ?? [];
    if (ask.stations !== undefined) {
      const next = stationsOf(ask.stations, otherStops(all, tool, key));
      // A section whose ends stay where they were keeps its towers; the others go automatic.
      towers = next.slice(1).map((s, i) => {
        const a = stations[i];
        const b = stations[i + 1];
        const same =
          a &&
          b &&
          a.lonlat[0] === next[i]!.lonlat[0] &&
          a.lonlat[1] === next[i]!.lonlat[1] &&
          b.lonlat[0] === s.lonlat[0] &&
          b.lonlat[1] === s.lonlat[1];
        return same ? (towers[i] ?? null) : null;
      });
      stations = next;
    }
    if (ask.towers !== undefined) towers = towersOf(ask.towers, Math.max(0, stations.length - 1));
    const doc: SpanDoc = {
      name:
        ask.name ??
        cur?.name ??
        (count > 0 ? tNow("ferry.lineN", { n: count + 1 }) : tNow("cable.defaultName")),
      mode: mode.id,
      system: contextOf(mode, ask.system, cur?.system, "system"),
      stations,
      towers,
      lineSpeed: override(ask.line_speed_ms, cur?.lineSpeed, "line_speed_ms", 0.5, 15),
      interval: override(ask.cabin_interval_s, cur?.interval, "cabin_interval_s", 5, 3600),
      maxSpan: override(ask.max_span_m, cur?.maxSpan, "max_span_m", 50, 5000),
      ...((ask.terrain ?? cur?.terrain) === false ? { terrain: false } : {}),
    };
    // Keep the catalogue cabin the planner picked while the line keeps its ropeway system.
    if (cur?.cabinId && cur.system === doc.system) doc.cabinId = cur.cabinId;
    const built = await buildSpan(doc, fns, notes);
    const line = spanSaved(doc, built.view, built.system, mode.colour ?? SPAN_COLOR, key);
    all[key] = inSameScenarios(all[key], line);
    return { doc: { tools: all }, line: spanOut(key, tool.id, doc, built), notes };
  }

  const tool = toolOf(fns, ask.tool, "water-route");
  const { key, fresh, count } = lineKeyOf(all, tool, ask.line);
  const cur = (fresh ? null : (all[key]?.doc as WaterDoc | undefined)) ?? null;
  const mode = modeOf(tool, ask.mode ?? cur?.mode);
  let piers = cur?.piers ?? [];
  let calls = cur?.calls ?? [];
  if (ask.piers !== undefined) {
    if (ask.piers.length > MAX_LINE_STOPS) fail(`a line has at most ${MAX_LINE_STOPS} piers`);
    const others = otherStops(all, tool, key);
    piers = ask.piers.map((p, i) => {
      const at = lonlat(p.lonlat, `pier ${i + 1}`);
      const shared = sharedStop(at, others);
      return {
        name: p.name ?? shared?.name ?? tNow("ferry.pier", { n: i + 1 }),
        lonlat: shared ? shared.lonlat : at,
        berths: Math.round(finite(p.berths ?? 1, `pier ${i + 1} berths`, 1, 50)),
        gangways: Math.round(finite(p.gangways ?? 1, `pier ${i + 1} gangways`, 1, 20)),
      };
    });
    if (ask.calls === undefined) calls = piers.map((_, i) => ({ pier: i, via: [] }));
  }
  if (ask.calls !== undefined)
    calls = ask.calls.map((c, i) => {
      if (!Number.isInteger(c.pier) || c.pier < 0 || c.pier >= piers.length)
        fail(`call ${i + 1} names pier ${c.pier}; piers are numbered 0 to ${piers.length - 1}`);
      if ((c.via ?? []).length > MAX_RING_POINTS)
        fail(`call ${i + 1} has more than ${MAX_RING_POINTS} via points`);
      return {
        pier: c.pier,
        via: (c.via ?? []).map((p, k) => lonlat(p, `call ${i + 1} via point ${k + 1}`)),
      };
    });
  if (calls.some((c) => c.pier >= piers.length))
    fail("a call names a pier the line no longer has; give the calls too");
  const zones: SpeedZone[] =
    ask.speed_zones !== undefined
      ? ask.speed_zones.map((z, i) => {
          if (!Array.isArray(z.ring) || z.ring.length < 3 || z.ring.length > MAX_RING_POINTS)
            fail(`speed zone ${i + 1} needs 3 to ${MAX_RING_POINTS} points`);
          return {
            name: z.name ?? `${i + 1}`,
            ring: z.ring.map((p, k) => lonlat(p, `speed zone ${i + 1} point ${k + 1}`)),
            max_kn: finite(z.max_kn, `speed zone ${i + 1} max_kn`, 0.5, 60),
          };
        })
      : (cur?.zones ?? []);
  const doc: WaterDoc = {
    name:
      ask.name ??
      cur?.name ??
      (count > 0 ? tNow("ferry.lineN", { n: count + 1 }) : tNow("ferry.defaultName")),
    mode: mode.id,
    vessel: contextOf(mode, ask.vessel, cur?.vessel, "vessel"),
    piers,
    calls: calls as WaterCall[],
    zones,
    headwayMin:
      ask.headway_min !== undefined
        ? finite(ask.headway_min, "headway_min", 1, 1440)
        : (cur?.headwayMin ?? 15),
    layoverS: override(ask.layover_s, cur?.layoverS, "layover_s", 0, 7200),
    paxPerCall: override(ask.pax_per_call, cur?.paxPerCall, "pax_per_call", 0, 10_000),
    speedKn: override(ask.speed_kn, cur?.speedKn, "speed_kn", 1, 60),
  };
  // Keep the catalogue vessel the planner picked while the line keeps its vessel type.
  if (cur?.vesselId && cur.vessel === doc.vessel) doc.vesselId = cur.vesselId;
  const built = await buildWater(doc, fns, notes);
  all[key] = inSameScenarios(all[key], waterSaved(doc, built.view, mode.colour ?? WATER_COLOR, key));
  return { doc: { tools: all }, line: waterOut(key, tool.id, doc, built), notes };
}
