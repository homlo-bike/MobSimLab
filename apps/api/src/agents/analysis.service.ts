import { Injectable, Optional } from "@nestjs/common";
import { PopulationLayersService } from "../population/layers.service";
import { ruleSettings, values } from "./values";
import type { CoverageResult } from "../shared/walk-types";
import {
  MAX_TILES,
  nearStopsNote,
  NetworkError,
  NetworkService,
  boxOfTiles,
  walkPieces,
} from "./network.service";
import {
  clockS,
  HIGH_CAPACITY,
  distanceM,
  type Line,
  type LonLat,
  modeDefaults,
  type ScenarioDoc,
  serviceSchema,
  stopsBbox,
} from "./scenario";
import { newJourneyPlanner, newWalkAnalysis, type Remote, type WalkAnalysisWasm } from "./wasm";

/**
 * Deterministic analyses on agent scenarios (ADR-0035 §5–§7): stop spacing, walk coverage with the
 * 15-minute walk rule as the headline, SDG 11.2.1, catchments, coverage gaps, suggested stops, journeys and
 * a benchmark table. Every number comes with the rule, parameters and assumption keys it rests on. The same
 * services will back the map layers and reports; agent tools are thin wrappers over them.
 */

export type Period = "peak" | "off_peak";
export const PRESETS = ["walk_minutes", "sdg_11_2_1", "catchment_by_mode", "frequent_only"] as const;
export type Preset = (typeof PRESETS)[number];

export interface DemandPoint {
  lon: number;
  lat: number;
  weight?: number;
}

/** The demand an analysis weighs: the points given, the project's population layer, or none (street length). */
export interface Demand {
  /** Weighted points; null to weigh by walkable street length. */
  points: { lon: number; lat: number; weight: number }[] | null;
  source: "given" | "population_layer" | "streets";
  /** What the points are, for the result's `demand` sentence (null for streets: each analysis says its grid). */
  label: string | null;
  /** Why street length is used (no layer, or nobody in the area). */
  note?: string;
}

export interface CoverageOptions {
  preset: Preset;
  /** `walk_minutes` and `frequent_only`: the walk limit; default `analysis.walk_rule_minutes`. */
  minutes?: number;
  /** Count stops with service in this period; default peak. */
  period?: Period;
  /** `frequent_only`: longest headway; default `analysis.frequent_headway_min`. */
  maxHeadwayMin?: number;
  stepFree?: boolean;
  demand?: DemandPoint[];
  walkSpeedKmh?: number;
}

interface WalkSettings {
  walk_speed_kmh: number;
  crossing_delay_s: number;
  step_free: boolean;
  max_snap_m: number;
}

interface Group {
  label: string;
  stops: number[];
  metric: "time" | "distance";
  limit: number;
}

export type { CoverageResult };

/** Purpose: whether a line runs in a period, and its headway there (minutes). */
export function headwayIn(l: Line, period: Period): number | null {
  return period === "peak" ? (l.headway_min.peak ?? null) : (l.headway_min.off_peak ?? null);
}

const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const pct = (v: number) => round(v * 100, 1);

@Injectable()
export class AnalysisService {
  constructor(
    private readonly network: NetworkService,
    @Optional() private readonly layers?: PopulationLayersService,
  ) {}

  /** Layer points read in the last minute, by project and area: a call that runs several analyses reads once. */
  private readonly recent = new Map<
    string,
    { at: number; points: ReturnType<PopulationLayersService["primaryPoints"]> }
  >();

  /**
   * Purpose: the demand an analysis over `area` weighs: the points the agent gave; else the residents of the
   * linked project's primary population layer (as the app's own analyses use); else none, so the analysis weighs
   * by walkable street length. The caller has already checked that the person may read the linked project.
   * Side effects: reads the population layer's features in the area (kept for a minute for the same area).
   */
  async demandFor(
    doc: ScenarioDoc,
    area: [number, number, number, number],
    given?: DemandPoint[],
  ): Promise<Demand> {
    if (given)
      return {
        points: given.map((d) => ({ lon: d.lon, lat: d.lat, weight: d.weight ?? 1 })),
        source: "given",
        label: "the demand points given (weights summed)",
      };
    const none = (note: string): Demand => ({ points: null, source: "streets", label: null, note });
    if (!doc.project_id || !this.layers)
      return none("the scenario is not linked to a project with a population layer");
    const layer = await this.layerPoints(doc.project_id, area);
    if (!layer) return none("the linked project has no ready population layer (import_population adds one)");
    if (layer.points.length === 0)
      return none(`the project's population layer "${layer.name}" has nobody in the study area`);
    return {
      points: layer.points,
      source: "population_layer",
      label:
        `residents from the project's population layer "${layer.name}", in ${layer.cellM} m cells` +
        (layer.partial
          ? "; the study area reaches past the area the layer covers, where nobody is counted"
          : ""),
    };
  }

  /** Purpose: the linked project's layer points over an area, read once a minute for the same area. */
  private layerPoints(projectId: string, area: [number, number, number, number]) {
    const now = Date.now();
    for (const [k, v] of this.recent) if (now - v.at > 60_000) this.recent.delete(k);
    const key = `${projectId}:${area.join(",")}`;
    let hit = this.recent.get(key);
    if (!hit) {
      hit = { at: now, points: this.layers!.primaryPoints(projectId, area) };
      hit.points.catch(() => this.recent.delete(key));
      this.recent.set(key, hit);
    }
    return hit.points;
  }

  /** Purpose: the area an analysis covers: the scenario's study area, else the stops plus a margin. */
  studyArea(doc: ScenarioDoc, marginM: number): [number, number, number, number] {
    return doc.study_area ?? stopsBbox(doc.stops, marginM);
  }

  private settings(o: { stepFree?: boolean; walkSpeedKmh?: number }): WalkSettings {
    return {
      walk_speed_kmh: o.walkSpeedKmh ?? values().walk_speed_kmh,
      crossing_delay_s: values().crossing_delay_s,
      step_free: o.stepFree ?? false,
      max_snap_m: 250,
    };
  }

  /** Purpose: the coverage groups of a preset, and a sentence saying exactly what is measured. */
  groups(doc: ScenarioDoc, o: CoverageOptions): { groups: Group[]; basis: string; keys: string[] } {
    const period = o.period ?? "peak";
    const minutes = o.minutes ?? values().walk_rule_minutes;
    const served = (pred: (l: Line) => boolean) => {
      const ids = new Set(
        doc.lines.filter((l) => headwayIn(l, period) !== null && pred(l)).flatMap((l) => l.stop_ids),
      );
      return doc.stops.flatMap((s, i) => (ids.has(s.id) ? [i] : []));
    };
    const speed = o.walkSpeedKmh ?? values().walk_speed_kmh;
    const walk = `walk at ${speed} km/h on the street network, ${values().crossing_delay_s} s per signalised crossing${o.stepFree ? ", step-free" : ""}`;
    const when = period === "peak" ? "stops with peak service" : "stops with off-peak service";
    switch (o.preset) {
      case "walk_minutes":
        return {
          groups: [
            {
              label: `${minutes}-minute walk`,
              stops: served(() => true),
              metric: "time",
              limit: minutes * 60,
            },
          ],
          basis: `${minutes}-minute walk to the nearest stop or station; ${walk}; all ${when}`,
          keys: ["analysis.walk_rule_minutes", "demand.walk_speed_kmh", "walk.crossing_delay_s"],
        };
      case "frequent_only": {
        const h = o.maxHeadwayMin ?? values().frequent_headway_min;
        return {
          groups: [
            {
              label: `${minutes}-minute walk, every ${h} min or better`,
              stops: served((l) => (headwayIn(l, period) ?? Infinity) <= h),
              metric: "time",
              limit: minutes * 60,
            },
          ],
          basis: `${minutes}-minute walk to a stop served at least every ${h} min (${period.replace("_", "-")}); ${walk}`,
          keys: ["analysis.walk_rule_minutes", "analysis.frequent_headway_min", "demand.walk_speed_kmh"],
        };
      }
      case "sdg_11_2_1":
        return {
          groups: [
            {
              label: "low capacity (bus, tram) within 500 m",
              stops: served((l) => !HIGH_CAPACITY.includes(l.mode)),
              metric: "distance",
              limit: 500,
            },
            {
              label: "high capacity (rail, metro) within 1000 m",
              stops: served((l) => HIGH_CAPACITY.includes(l.mode)),
              metric: "distance",
              limit: 1000,
            },
          ],
          basis:
            "UN SDG indicator 11.2.1: 500 m walking distance to a low-capacity stop or 1000 m to a high-capacity " +
            `stop, along the street network; fixed by the UN-Habitat definition; ${when}`,
          keys: [],
        };
      case "catchment_by_mode": {
        const modes = [...new Set(doc.lines.map((l) => l.mode))];
        return {
          groups: modes.map((m) => ({
            label: `${m} within ${modeDefaults(m).catchment_m} m`,
            stops: served((l) => l.mode === m),
            metric: "distance" as const,
            limit: modeDefaults(m).catchment_m,
          })),
          basis: `walking distance per mode from mode.catchment_m, along the street network; ${when}`,
          keys: ["mode.catchment_m"],
        };
      }
    }
  }

  /**
   * Purpose: run a coverage preset on a scenario.
   * Output: covered share with the crow-flies comparison, per group, by 5-minute band, the basis sentence,
   * and the demand used. Side effects: may fetch walk tiles.
   */
  async coverage(
    doc: ScenarioDoc,
    o: CoverageOptions,
    extra: { listUncovered?: number; cellsM?: number } = {},
  ) {
    if (doc.stops.length === 0) throw new NetworkError("The scenario has no stops yet.");
    const { groups, basis, keys } = this.groups(doc, o);
    const settings = this.settings(o);
    const reach = Math.max(
      ...groups.map((g) =>
        g.metric === "time" ? (g.limit / 3600) * settings.walk_speed_kmh * 1000 : g.limit,
      ),
    );
    const area = this.studyArea(doc, reach);
    const { graph: w, nearStops } = await this.network.walkGraphNear(
      area,
      doc.stops,
      reach,
      "walk",
      doc.project_id,
    );
    const dem = await this.demandFor(doc, area, o.demand);
    const raw = JSON.parse(
      await w.coverage(
        JSON.stringify({
          stops: doc.stops.map((s) => ({ id: s.id, lon: s.lon, lat: s.lat })),
          groups,
          demand: dem.points,
          study_area: area,
          settings,
          list_uncovered: extra.listUncovered ?? 0,
          street_cells_m: dem.points ? null : (extra.cellsM ?? null),
        }),
      ),
    ) as CoverageResult;
    const demand =
      raw.demand_kind === "points"
        ? dem.label!
        : `walkable street length in the study area, as ${dem.note ?? "no demand was given"}`;
    const streets = nearStopsNote(nearStops, reach);
    return {
      preset: o.preset,
      headline: `${pct(raw.share)} % covered: ${basis}`,
      covered_share_pct: pct(raw.share),
      crow_flies_share_pct: pct(raw.buffer_share),
      basis,
      demand,
      demand_source: dem.source,
      demand_total: round(raw.total, 0),
      demand_covered: round(raw.covered, 0),
      groups: raw.groups.map((g) => ({ label: g.label, share_pct: pct(g.share) })),
      minutes_bands: raw.minutes_bands.map((b) => ({
        minutes: b.to_min === null ? `${b.from_min}+` : `${b.from_min}–${b.to_min}`,
        share_pct: raw.total > 0 ? pct(b.demand / raw.total) : 0,
      })),
      study_area: raw.study_area.map((v) => round(v, 5)),
      study_area_source: doc.study_area ? "scenario study area" : `stops plus ${Math.round(reach)} m`,
      ...(streets ? { streets_loaded: streets } : {}),
      stops_off_network: raw.stops_off_network,
      demand_off_network: raw.demand_off_network,
      assumption_keys: keys,
      raw,
    };
  }

  /** Purpose: uncovered demand, largest first, as GeoJSON points (`find_coverage_gaps`). */
  async gaps(doc: ScenarioDoc, o: CoverageOptions, limit: number) {
    const r = await this.coverage(doc, o, { listUncovered: limit, cellsM: 200 });
    const walk = o.preset === "walk_minutes" || o.preset === "frequent_only";
    const { raw, ...rest } = r;
    return {
      ...rest,
      gaps: {
        type: "FeatureCollection",
        features: raw.uncovered.map((u) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [round(u.lon, 6), round(u.lat, 6)] },
          properties: {
            demand: round(u.weight, 0),
            demand_unit:
              rest.demand_source === "population_layer"
                ? "residents"
                : raw.demand_kind === "points"
                  ? "weight"
                  : "street metres in a 200 m cell",
            nearest_stop:
              u.nearest === null
                ? "unreachable on foot"
                : walk
                  ? `${round(u.nearest / 60)} min`
                  : `${Math.round(u.nearest)} m`,
          },
        })),
      },
    };
  }

  /** Purpose: walk network coloured by minutes to the nearest stop, as GeoJSON (map layer and tool). */
  async catchment(doc: ScenarioDoc, minutes: number, o: { stepFree?: boolean; stopIds?: string[] } = {}) {
    const stops = doc.stops.filter((s) => !o.stopIds || o.stopIds.includes(s.id));
    if (stops.length === 0) throw new NetworkError("No stops to measure from.");
    const settings = this.settings(o);
    const reach = (minutes / 60) * settings.walk_speed_kmh * 1000;
    const { graph: w } = await this.network.walkGraphNear(
      this.studyArea(doc, reach),
      stops,
      reach,
      "walk",
      doc.project_id,
    );
    const gj = JSON.parse(
      await w.catchment(
        JSON.stringify(stops.map((s) => ({ id: s.id, lon: s.lon, lat: s.lat }))),
        minutes,
        JSON.stringify(settings),
      ),
    ) as { type: string; features: unknown[] };
    return gj;
  }

  /** Purpose: stop spacing per line direction along the route and on foot (ADR-0035 §5). */
  async spacing(doc: ScenarioDoc, lineId?: string, onFoot = true) {
    const lines = doc.lines.filter((l) => !lineId || l.id === lineId);
    if (lineId && lines.length === 0) throw new NetworkError(`no line ${lineId}`);
    const byId = new Map(doc.stops.map((s) => [s.id, s]));
    let w: Remote<WalkAnalysisWasm> | null = null;
    let walkNote: string | null = null;
    if (onFoot && lines.length) {
      try {
        const stops = lines.flatMap((l) => l.stop_ids.map((id) => byId.get(id)!));
        w = await this.network.walkGraph(stopsBbox(stops, 300), "walk", doc.project_id);
      } catch (e) {
        if (!(e instanceof NetworkError)) throw e;
        walkNote = `on-foot distances left out: ${e.message}`;
      }
    }
    const spacingOf = async (req: object) => {
      if (w) return JSON.parse(await w.spacing(JSON.stringify(req))) as SpacingResult;
      // Spacing does not need a walk graph; use a throw-away analysis object.
      const tmp = await newWalkAnalysis();
      try {
        return JSON.parse(await tmp.spacing(JSON.stringify(req))) as SpacingResult;
      } finally {
        tmp.free();
      }
    };
    const all: number[] = [];
    const out = [];
    for (const l of lines) {
      const r = doc.routed[l.id];
      const d = modeDefaults(l.mode);
      const dir = r?.directions[0];
      const res = await spacingOf({
        stops: l.stop_ids.map((id) => {
          const s = byId.get(id)!;
          return { id: s.id, lon: s.lon, lat: s.lat };
        }),
        // A line laid straight between its stations has no path of its own to measure along.
        route: r?.source === "straight" ? null : (dir?.coords ?? null),
        guidance_m: [d.stop_spacing_m[0], d.stop_spacing_m[2]],
        settings: this.settings({}),
      });
      all.push(...res.segments.map((s) => s.along_m));
      out.push({
        line: l.id,
        mode: l.mode,
        measured_along: res.geometry === "route" ? "routed path" : "straight line between stops",
        guidance_m: { low: d.stop_spacing_m[0], central: d.stop_spacing_m[1], high: d.stop_spacing_m[2] },
        along_m: res.along,
        on_foot_m: res.walk.count ? res.walk : null,
        too_short: res.short,
        too_long: res.long,
        histogram: res.histogram,
        segments: res.segments,
      });
    }
    return {
      lines: out,
      note: walkNote,
      assumption_keys: ["mode.stop_spacing_m"],
      all_lines_median_m: median(all),
    };
  }

  /**
   * Purpose: greedy maximal-covering suggestion of new stops along the scenario's routes (ADR-0035 §6).
   * Candidates are placed every 100 m along each line's routed path, at least the mode's low spacing from
   * every other stop.
   */
  async suggestStops(
    doc: ScenarioDoc,
    k: number,
    o: { lineId?: string; minutes?: number; demand?: DemandPoint[]; returnInstance?: boolean },
  ) {
    const minutes = o.minutes ?? values().walk_rule_minutes;
    const lines = doc.lines.filter((l) => !o.lineId || l.id === o.lineId);
    if (lines.length === 0)
      throw new NetworkError(o.lineId ? `no line ${o.lineId}` : "The scenario has no lines.");
    const candidates: { id: string; lon: number; lat: number }[] = [];
    for (const l of lines) {
      const coords = doc.routed[l.id]?.directions[0]?.coords ?? [];
      sample(coords, 100).forEach((p, i) =>
        candidates.push({ id: `${l.id}@${i * 100}m`, lon: p[0], lat: p[1] }),
      );
    }
    const minSpacing = Math.min(...lines.map((l) => modeDefaults(l.mode).stop_spacing_m[0] ?? 0));
    const settings = this.settings({});
    const reach = (minutes / 60) * settings.walk_speed_kmh * 1000;
    const area = this.studyArea(doc, reach);
    const cands = thin(candidates, 400);
    const dem = await this.demandFor(doc, area, o.demand);
    const demand = dem.points;
    const ask = (
      existing: { id: string; lon: number; lat: number }[],
      cs: { id: string; lon: number; lat: number }[],
      studyArea: [number, number, number, number],
      instance: boolean,
    ) =>
      JSON.stringify({
        existing,
        candidates: cs,
        demand,
        street_cells_m: 150,
        study_area: studyArea,
        limit_s: minutes * 60,
        k,
        min_spacing_m: minSpacing,
        settings,
        return_instance: instance,
      });
    const existing = doc.stops.map((s) => ({ id: s.id, lon: s.lon, lat: s.lat }));
    const near = this.network.nearTiles(area, [...doc.stops, ...cands], reach);
    if (near.length > MAX_TILES) {
      const r = await this.suggestInPieces(doc, area, near, reach, existing, cands, minSpacing, k, ask);
      return {
        ...this.suggestionReport(r.raw, minutes, minSpacing, cands, doc, dem),
        pieces: r.pieces,
        streets_loaded:
          `The streets within walking reach of the stops and candidates span ${near.length} tiles, more than the ` +
          `${MAX_TILES} loaded at once, so the area was measured in ${r.pieces} pieces: each counts the demand in ` +
          "its own part and walks into the next part, so nothing is counted twice. Suggestions are picked from all " +
          "pieces by the demand they add; a candidate's demand across a piece's edge counts in its own piece only.",
      };
    }
    const { graph: w, nearStops } = await this.network.walkGraphNear(
      area,
      [...doc.stops, ...cands],
      reach,
      "walk",
      doc.project_id,
    );
    const r = JSON.parse(
      await w.suggest_stops(ask(existing, cands, area, o.returnInstance ?? false)),
    ) as SuggestRaw;
    const streets = nearStopsNote(nearStops, reach);
    return {
      ...this.suggestionReport(r, minutes, minSpacing, cands, doc, dem),
      ...(streets ? { streets_loaded: streets } : {}),
    };
  }

  /**
   * Purpose: suggest_stop_locations over an area too large to load at once: the greedy choice in each piece
   * (`walkPieces`), merged by the demand each suggestion adds. Greedy gains fall from one pick to the next, and
   * pieces count disjoint demand, so taking the largest gains of all pieces in turn is the greedy choice over the
   * whole area, apart from suggestions closer than the spacing across a piece's edge, which are skipped.
   * Output: the merged result (no covering instance: too large for the exact solver) and the number of pieces.
   */
  private async suggestInPieces(
    doc: ScenarioDoc,
    area: [number, number, number, number],
    near: [number, number][],
    reach: number,
    existing: { id: string; lon: number; lat: number }[],
    cands: { id: string; lon: number; lat: number }[],
    minSpacing: number,
    k: number,
    ask: (
      existing: { id: string; lon: number; lat: number }[],
      cs: { id: string; lon: number; lat: number }[],
      studyArea: [number, number, number, number],
      instance: boolean,
    ) => string,
  ): Promise<{ raw: SuggestRaw; pieces: number }> {
    const pieces = walkPieces(area, near, reach);
    const inBox = (b: [number, number, number, number]) => (p: { lon: number; lat: number }) =>
      p.lon >= b[0] && p.lon <= b[2] && p.lat >= b[1] && p.lat <= b[3];
    const merged: SuggestRaw = {
      demand_kind: "",
      total: 0,
      covered_before: 0,
      covered_after: 0,
      suggestions: [],
    };
    const found: SuggestRaw["suggestions"] = [];
    for (const piece of pieces) {
      const cs = cands.filter(inBox(piece.core));
      const box = boxOfTiles(piece.tiles);
      const w = await this.network.pieceGraph(piece, "walk", doc.project_id);
      const r = JSON.parse(
        await w.suggest_stops(ask(existing.filter(inBox(box)), cs, piece.core, false)),
      ) as SuggestRaw;
      merged.demand_kind ||= r.demand_kind;
      merged.total += r.total;
      merged.covered_before += r.covered_before;
      found.push(...r.suggestions);
    }
    found.sort((a, b) => b.gain - a.gain);
    for (const s of found) {
      if (merged.suggestions.length >= k) break;
      if (merged.suggestions.some((c) => distanceM([c.lon, c.lat], [s.lon, s.lat]) < minSpacing)) continue;
      merged.suggestions.push(s);
    }
    merged.covered_after = merged.covered_before + merged.suggestions.reduce((a, s) => a + s.gain, 0);
    return { raw: merged, pieces: pieces.length };
  }

  private suggestionReport(
    r: SuggestRaw,
    minutes: number,
    minSpacing: number,
    cands: { id: string; lon: number; lat: number }[],
    doc: ScenarioDoc,
    dem: Demand,
  ) {
    const share = (v: number) => (r.total > 0 ? pct(v / r.total) : 0);
    return {
      method:
        "Maximal Covering Location Problem (Church & ReVelle 1974), greedy: each step adds the candidate that brings " +
        "the most uncovered demand within the walk limit; at least 63 % of the optimum, exact for one stop",
      rule: `${minutes}-minute walk on the street network`,
      demand:
        r.demand_kind === "points"
          ? dem.label!
          : `walkable street length in 150 m cells, as ${dem.note ?? "no demand was given"}`,
      demand_source: dem.source,
      min_spacing_m: minSpacing,
      covered_before_pct: share(r.covered_before),
      covered_after_pct: share(r.covered_after),
      suggestions: r.suggestions.map((s) => {
        const rules = stopRules(doc, s.candidate, [s.lon, s.lat]);
        return {
          near: s.candidate,
          lon: round(s.lon, 6),
          lat: round(s.lat, 6),
          gain_pct: share(s.gain),
          ...(rules ? { design_rules: rules } : {}),
        };
      }),
      design_rules:
        "each suggestion is scored against the stop spacing rule as Checks would find it once the stop is added: the " +
        "gaps to the line's stops before and after it against the mode's range (the project's own where set), " +
        "shown as the project's rule setting wants it",
      how_to_apply:
        "Add a stop with add_stop and insert its id into the line's stop_ids with update_line, then run coverage_report again.",
      instance: r.instance,
      suggestions_raw: r.suggestions,
      context: { raw: r, minutes, minSpacing, cands, doc, dem },
    };
  }

  /**
   * Purpose: the suggestion report for a chosen set of candidates (indices into the candidates sent), as the
   * exact solver picks them: gains are the demand each adds in the order given, from the covering problem.
   */
  applyChoice(greedy: ReturnType<AnalysisService["suggestionReport"]>, chosen: number[]) {
    const { raw, minutes, minSpacing, cands, doc, dem } = greedy.context;
    const inst = raw.instance!;
    const covered = new Set<number>();
    const suggestions = chosen.map((ci) => {
      const cover = inst.cover[inst.candidates.indexOf(ci)] ?? [];
      let gain = 0;
      for (const p of cover)
        if (!covered.has(p)) {
          covered.add(p);
          gain += inst.weights[p]!;
        }
      const c = cands[ci]!;
      return { candidate: c.id, lon: c.lon, lat: c.lat, gain };
    });
    suggestions.sort((a, b) => b.gain - a.gain);
    const after = raw.covered_before + suggestions.reduce((a, s) => a + s.gain, 0);
    const rep = this.suggestionReport(
      { ...raw, covered_after: after, suggestions },
      minutes,
      minSpacing,
      cands,
      doc,
      dem,
    );
    const { instance, suggestions_raw, context, ...out } = rep;
    void instance;
    void suggestions_raw;
    void context;
    return {
      ...out,
      method:
        "Maximal Covering Location Problem (Church & ReVelle 1974), solved as a mixed-integer programme with HiGHS " +
        "from a greedy start: the chosen stops together bring the most uncovered demand within the walk limit",
    };
  }

  /** Purpose: the scenario's service as a published timetable with frequency patterns (ADR-0034). */
  timetable(doc: ScenarioDoc) {
    const pats: object[] = [];
    for (const l of doc.lines) {
      const r = doc.routed[l.id];
      if (!r) continue;
      const sv = l.service ?? serviceSchema.parse({});
      const d = modeDefaults(l.mode);
      r.directions.forEach((dir, di) => {
        if (dir.run_s.length !== dir.stop_ids.length) return;
        pats.push({
          pattern_id: `${l.id}:${di}`,
          route_id: l.id,
          direction_id: di,
          service_id: "weekday",
          stops: dir.stop_ids.map((s, i) => ({
            stop_id: s,
            run_time: Math.round((dir.run_s[i] ?? 0) * (1 + d.recovery_share)),
            dwell_time: i === 0 || i === dir.stop_ids.length - 1 ? 0 : d.dwell_s,
          })),
          periods: periods(sv, l),
        });
      });
    }
    return {
      stops: doc.stops.map((s) => ({ stop_id: s.id, stop_name: s.name, stop_lat: s.lat, stop_lon: s.lon })),
      routes: doc.lines.map((l) => ({
        route_id: l.id,
        route_short_name: l.name,
        mode: l.mode,
        route_color: (l.colour ?? modeDefaults(l.mode).colour).replace("#", ""),
      })),
      trips: [],
      transfers: [],
      frequency_patterns: pats,
    };
  }

  /**
   * Purpose: plan journeys A → B on the scenario with the journey planner (ADR-0034).
   * Output: the fastest journey and alternatives with fewer changes, summarised.
   */
  async planJourney(
    doc: ScenarioDoc,
    from: LonLat,
    to: LonLat,
    timeS: number,
    mode: "depart_at" | "arrive_by",
  ) {
    const p = await newJourneyPlanner(JSON.stringify(this.timetable(doc)), "{}");
    try {
      const plan = JSON.parse(await p.plan(JSON.stringify({ from, to, time_s: timeS, mode }))) as {
        journeys: Journey[];
      };
      return plan.journeys.map(summariseJourney);
    } finally {
      p.free();
    }
  }

  /** Purpose: operating figures of one line from its routing, headways and service day (TCQSM method). */
  lineFigures(doc: ScenarioDoc, l: Line) {
    const r = doc.routed[l.id];
    const d = modeDefaults(l.mode);
    const sv = l.service ?? serviceSchema.parse({});
    const dirs = r?.directions ?? [];
    const tripS = dirs.map(
      (dir) =>
        dir.run_s.reduce((a, b) => a + b, 0) * (1 + d.recovery_share) +
        Math.max(0, dir.stop_ids.length - 2) * d.dwell_s,
    );
    const cycleS = tripS.reduce((a, b) => a + b, 0) + dirs.length * d.layover_min * 60;
    const peakH = l.headway_min.peak;
    const peakVehicles = peakH ? Math.ceil(cycleS / (peakH * 60)) : 0;
    const departures = periods(sv, l).reduce(
      (a, p) => a + Math.max(0, Math.ceil((p.end_time - p.start_time) / p.headway_secs)),
      0,
    );
    const lengthM = dirs.reduce((a, dir) => a + dir.length_m, 0);
    return {
      line: l.id,
      mode: l.mode,
      length_km: round((dirs[0]?.length_m ?? 0) / 1000, 2),
      one_way_min: round((tripS[0] ?? 0) / 60, 1),
      commercial_speed_kmh: tripS[0] ? round((dirs[0]!.length_m / tripS[0]) * 3.6, 1) : null,
      cycle_min: round(cycleS / 60, 1),
      peak_vehicles: peakVehicles,
      fleet: Math.ceil(peakVehicles * (1 + d.spare_share)),
      departures_per_direction: departures,
      vehicle_km_per_day: round((departures * lengthM) / 1000, 0),
      vehicle_hours_per_day: round((departures * tripS.reduce((a, b) => a + b, 0)) / 3600, 1),
      mean_wait_peak_min: peakH ? round(peakH / 2, 1) : null,
    };
  }

  /**
   * Purpose: one benchmark row for a scenario: network size, operating figures, spacing and coverage KPIs
   * from the KPI catalogue. Journeys are added when origin–destination pairs are given.
   */
  async benchmark(
    doc: ScenarioDoc,
    o: { odPairs?: [LonLat, LonLat][]; departS?: number; demand?: DemandPoint[] },
  ) {
    const figures = doc.lines.map((l) => this.lineFigures(doc, l));
    const sum = (k: "peak_vehicles" | "fleet" | "vehicle_km_per_day" | "vehicle_hours_per_day") =>
      round(
        figures.reduce((a, f) => a + f[k], 0),
        1,
      );
    const kpi: Record<string, number | string | null> = {
      stops: doc.stops.length,
      lines: doc.lines.length,
      route_km: round(
        figures.reduce((a, f) => a + f.length_km, 0),
        1,
      ),
      peak_vehicles: sum("peak_vehicles"),
      fleet: sum("fleet"),
      vehicle_km_per_day: sum("vehicle_km_per_day"),
      vehicle_hours_per_day: sum("vehicle_hours_per_day"),
    };
    const notes: string[] = [];
    try {
      kpi.median_stop_spacing_m = (await this.spacing(doc, undefined, false)).all_lines_median_m;
      const walk = await this.coverage(doc, { preset: "walk_minutes", demand: o.demand });
      kpi.walk_15_min_coverage_pct = walk.covered_share_pct;
      kpi.sdg_11_2_1_pct = (
        await this.coverage(doc, { preset: "sdg_11_2_1", demand: o.demand })
      ).covered_share_pct;
      notes.push(`coverage: ${walk.basis}; demand: ${walk.demand}; area: ${walk.study_area_source}`);
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      notes.push(`coverage left out: ${e.message}`);
    }
    if (o.odPairs?.length) {
      const times = [];
      for (const [a, b] of o.odPairs)
        times.push((await this.planJourney(doc, a, b, o.departS ?? 8 * 3600, "depart_at"))[0]);
      const ok = times.filter((j): j is JourneySummary => Boolean(j));
      kpi.median_journey_min = ok.length ? median(ok.map((j) => j.total_min)) : null;
      kpi.journeys_found = `${ok.length} of ${times.length}`;
    }
    return { kpi, lines: figures, notes };
  }
}

/** Purpose: service periods of a line for the journey planner (peak windows, off-peak in between). */
export function periods(sv: { first: string; last: string; peaks: [string, string][] }, l: Line) {
  const out: { start_time: number; end_time: number; headway_secs: number; kind: Period }[] = [];
  const first = clockS(sv.first);
  const last = clockS(sv.last);
  const peaks = [...sv.peaks].map(([a, b]) => [clockS(a), clockS(b)] as const).sort((a, b) => a[0] - b[0]);
  const push = (a: number, b: number, kind: Period) => {
    const h = headwayIn(l, kind);
    if (h && b > a) out.push({ start_time: a, end_time: b, headway_secs: Math.round(h * 60), kind });
  };
  let t = first;
  for (const [a, b] of peaks) {
    const from = Math.max(a, first);
    const to = Math.min(b, last);
    if (to <= from) continue;
    if (from > t) push(t, from, "off_peak");
    push(from, to, "peak");
    t = to;
  }
  if (last + 1 > t) push(t, last + 1, "off_peak");
  return out;
}

/** Raw result of the Rust suggestion (crates/street-routing `walk::SuggestResult`). */
interface SuggestRaw {
  demand_kind: string;
  total: number;
  covered_before: number;
  covered_after: number;
  suggestions: { candidate: string; lon: number; lat: number; gain: number }[];
  instance?: { weights: number[]; candidates: number[]; cover: number[][]; conflicts: [number, number][] };
}

interface SpacingStats {
  count: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  min: number;
  max: number;
}
interface SpacingResult {
  geometry: "route" | "straight";
  segments: {
    from: string;
    to: string;
    along_m: number;
    straight_m: number;
    walk_m: number | null;
    flag: string | null;
  }[];
  along: SpacingStats;
  walk: SpacingStats;
  histogram: { from_m: number; to_m: number; count: number }[];
  short: number;
  long: number;
}

interface Journey {
  depart_s: number;
  arrive_s: number;
  total_s: number;
  rides: number;
  transfers: number;
  walk_m: number;
  breakdown: Record<string, number>;
  legs: {
    type: string;
    route_short_name?: string;
    from?: { name: string };
    to?: { name: string };
    start_s: number;
    end_s: number;
  }[];
}
export interface JourneySummary {
  depart: string;
  arrive: string;
  total_min: number;
  transfers: number;
  walk_m: number;
  breakdown_min: Record<string, number>;
  rides: string[];
}

function clock(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function summariseJourney(j: Journey): JourneySummary {
  return {
    depart: clock(j.depart_s),
    arrive: clock(j.arrive_s),
    total_min: round(j.total_s / 60, 1),
    transfers: j.transfers,
    walk_m: Math.round(j.walk_m),
    breakdown_min: Object.fromEntries(
      Object.entries(j.breakdown).map(([k, v]) => [k.replace(/_s$/, ""), round(v / 60, 1)]),
    ),
    rides: j.legs
      .filter((l) => l.type === "ride")
      .map(
        (l) => `${l.route_short_name} ${l.from?.name} ${clock(l.start_s)} → ${l.to?.name} ${clock(l.end_s)}`,
      ),
  };
}

/** Purpose: median of a list (0 when empty). */
export function median(v: number[]): number {
  if (v.length === 0) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Purpose: points every `stepM` metres along a polyline. */
export function sample(coords: LonLat[], stepM: number): LonLat[] {
  const out: LonLat[] = [];
  let carry = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const k = Math.cos((a[1] * Math.PI) / 180) * 111_195;
    const len = Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * 111_195);
    let t = carry;
    while (t <= len) {
      const f = len > 0 ? t / len : 0;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      t += stepM;
    }
    carry = t - len;
  }
  return out;
}

/** Purpose: keep at most `n` items, evenly spread. */
function thin<T>(v: T[], n: number): T[] {
  if (v.length <= n) return v;
  return Array.from({ length: n }, (_, i) => v[Math.floor((i * v.length) / n)]!);
}

/** Purpose: how far along a polyline, m, the point of it nearest to `p` is. */
export function alongOf(coords: readonly LonLat[], p: LonLat): number {
  let best = Infinity;
  let at = 0;
  let run = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const k = Math.cos((a[1] * Math.PI) / 180) * 111_195;
    const [bx, by] = [(b[0] - a[0]) * k, (b[1] - a[1]) * 111_195];
    const [px, py] = [(p[0] - a[0]) * k, (p[1] - a[1]) * 111_195];
    const len2 = bx * bx + by * by;
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    const d = Math.hypot(px - bx * t, py - by * t);
    const len = Math.sqrt(len2);
    if (d < best) {
      best = d;
      at = run + len * t;
    }
    run += len;
  }
  return at;
}

/** One design rule finding of a suggested stop. */
export interface StopRuleFinding {
  rule: "stop_spacing";
  severity: "error" | "warning" | "info";
  found_as?: "warning" | "info";
  text: string;
}

/**
 * Purpose: a suggested stop scored against the stop spacing design rule, as the Checks panel would find it once
 * the stop is added: the gaps to the line's stops before and after it along the route against the mode's range
 * (the linked project's own where it set one), shown as the project's rule setting wants it. Also whether it
 * splits a gap that was longer than the range. Inputs: the scenario, the candidate id (`<line>@<metres>m`).
 * Output: null when the candidate is not on a line of the scenario.
 */
export function stopRules(doc: ScenarioDoc, candidate: string, at: LonLat) {
  const m = /^(.+)@(\d+)m$/.exec(candidate);
  const line = m ? doc.lines.find((l) => l.id === m[1]) : undefined;
  const coords = line ? (doc.routed[line.id]?.directions[0]?.coords ?? []) : [];
  if (!line || coords.length < 2) return null;
  const here = alongOf(coords, at);
  const byId = new Map(doc.stops.map((s) => [s.id, s]));
  const along = line.stop_ids
    .map((id) => byId.get(id))
    .filter((s) => s !== undefined)
    .map((s) => alongOf(coords, [s.lon, s.lat]));
  const before = Math.max(...along.filter((a) => a < here), -Infinity);
  const after = Math.min(...along.filter((a) => a > here), Infinity);
  const [lo, , hi] = modeDefaults(line.mode).stop_spacing_m as [number, number, number];
  const setting = ruleSettings().stop_spacing;
  const findings: StopRuleFinding[] = [];
  let off = 0;
  const gaps: number[] = [];
  for (const [gap, side] of [
    [here - before, "before"],
    [after - here, "after"],
  ] as const) {
    if (!Number.isFinite(gap)) continue;
    gaps.push(Math.round(gap));
    if (gap >= lo && gap <= hi) continue;
    if (setting === "off") {
      off++;
      continue;
    }
    const found = gap < lo / 2 || gap > hi * 2 ? "warning" : "info";
    const severity = setting && found === "warning" ? setting : found;
    findings.push({
      rule: "stop_spacing",
      severity,
      ...(severity !== found ? { found_as: found } : {}),
      text:
        gap < lo
          ? `${Math.round(gap)} m to the stop ${side} it, shorter than the ${line.mode} range's ${lo} m`
          : `${Math.round(gap)} m to the stop ${side} it, longer than the ${line.mode} range's ${hi} m`,
    });
  }
  const split = after - before;
  return {
    line: line.id,
    gaps_m: gaps,
    range_m: [lo, hi] as [number, number],
    meets_rules: findings.length === 0,
    ...(Number.isFinite(split) && split > hi ? { splits_long_gap_m: Math.round(split) } : {}),
    findings,
    ...(off ? { turned_off: off } : {}),
  };
}
