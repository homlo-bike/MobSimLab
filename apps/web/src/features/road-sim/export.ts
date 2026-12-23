/**
 * A road run's results as Parquet tables for Python, R, DuckDB and GIS tools: the lines' measures, the
 * vehicles' trajectories and stop times, the events (gridlock, empty battery, not back in the depot) and the
 * places where time was lost. Tables with a place are GeoParquet (points in WGS 84).
 */
import type { Column } from "./parquet";
import type { JunctionGroup, JunctionReport, Replay, RoadResult } from "./types";
import { callStride } from "./replay";

export interface RoadTable {
  /** File name without extension. */
  name: string;
  columns: Column[];
}

/** A lane group of a junction approach, with its junction and the period it was measured in. */
interface JunctionExportRow {
  j: JunctionReport;
  street: string;
  fromDeg: number;
  g: JunctionGroup;
  run: RoadResult["run"];
}

function junctionRowsOf(js: JunctionReport[] | undefined, run: RoadResult["run"]): JunctionExportRow[] {
  return (js ?? []).flatMap((j) =>
    j.approaches.flatMap((a) => a.groups.map((g) => ({ j, street: a.street, fromDeg: a.from_deg, g, run }))),
  );
}

/** The junction report, one row per lane group of an approach; null without rows. */
function junctionTable(rows: JunctionExportRow[]): RoadTable | null {
  if (!rows.length) return null;
  return table("junctions", rows, {
    peak_from_s: ["double", (r) => r.run?.from_s],
    peak_to_s: ["double", (r) => r.run?.to_s],
    junction_id: ["text", (r) => r.j.id],
    junction: ["text", (r) => r.j.name || null],
    control: ["text", (r) => r.j.kind],
    junction_los: ["text", (r) => r.j.los],
    junction_delay_s: ["double", (r) => r.j.delay_s],
    approach: ["text", (r) => r.street],
    approach_from_deg: ["int", (r) => r.fromDeg],
    turns: ["text", (r) => r.g.turns],
    bus_lane: ["text", (r) => (r.g.bus ? "yes" : "no")],
    lanes: ["int", (r) => r.g.lanes],
    volume_pcph: ["double", (r) => r.g.volume_pcph],
    capacity_pcph: ["double", (r) => r.g.capacity_pcph],
    vc: ["double", (r) => r.g.vc],
    delay_s: ["double", (r) => r.g.delay_s],
    queue_p95_m: ["double", (r) => r.g.queue_m],
    los: ["text", (r) => r.g.los],
    geometry: ["point", (r) => r.j.lonlat],
  });
}

const STOP_KINDS = ["along", "first", "back_at_first"] as const;

/** Columns from rows: every key of `spec` becomes a column of its type. */
function table<R>(
  name: string,
  rows: readonly R[],
  spec: Record<string, [Column["type"], (r: R) => number | string | [number, number] | null | undefined]>,
): RoadTable {
  return {
    name,
    columns: Object.entries(spec).map(([column, [type, of]]) => {
      const values = rows.map((r) => {
        const x = of(r);
        if (x === undefined || x === null) return null;
        return typeof x === "number" && !Number.isFinite(x) ? null : x;
      });
      return { name: column, type, values } as Column;
    }),
  };
}

/**
 * Purpose: the tables of a road run.
 * Inputs: the run's result; its replay (the vehicles' tracks and stop times), or null when it has none.
 * Output: `lines`, `events`, `hotspots`, `junctions`, `priority_lines` and `priority_junctions` (runs with
 * signal priority), `corridor_lines` and `corridor_junctions` (runs with corridor signal plans), `counts` (runs with a car matrix
 * fitted to traffic counts), and with a replay `trajectories` and `stop_times`. A run
 * of both peaks adds the second peak's tables with `_peak2` after their name; its junctions are in `junctions`
 * with their peak. Times are seconds after midnight. Tables with no rows are left out.
 */
export function roadTables(result: RoadResult, replay: Replay | null): RoadTable[] {
  const second = result.second;
  if (second) {
    const first = roadTables({ ...result, second: undefined }, replay);
    const own = roadTables({ ...result, ...second, second: undefined }, null).filter(
      (t) => t.name !== "junctions",
    );
    const both = junctionTable([
      ...junctionRowsOf(result.junctions, result.run),
      ...junctionRowsOf(second.junctions, second.run),
    ]);
    return [
      ...first.filter((t) => t.name !== "junctions"),
      ...(both ? [both] : []),
      ...own.map((t) => ({ ...t, name: `${t.name}_peak2` })),
    ];
  }
  const lineName = new Map(result.lines.map((l) => [l.index, l.name]));
  const tables: RoadTable[] = [
    table("lines", result.lines, {
      line_index: ["int", (l) => l.index],
      line: ["text", (l) => l.name],
      mode: ["text", (l) => l.mode],
      energy: ["text", (l) => l.energy],
      problem: ["text", (l) => l.problem],
      vehicles: ["int", (l) => l.vehicles],
      trips: ["int", (l) => l.trips],
      trips_run: ["int", (l) => l.trips_run],
      circuit_m: ["double", (l) => l.circuit_m],
      cycle_s: ["double", (l) => l.cycle_s],
      planned_run_s: ["double", (l) => l.planned_run_s],
      run_cycle_s: ["double", (l) => l.run_cycle_s],
      speed_kmh: ["double", (l) => l.speed_kmh],
      punctuality: ["double", (l) => l.punctuality],
      mean_delay_s: ["double", (l) => l.mean_delay_s],
      p95_delay_s: ["double", (l) => l.p95_delay_s],
      bunched_share: ["double", (l) => l.bunched_share],
      lost_traffic_s: ["double", (l) => l.lost_traffic_s],
      lost_signals_s: ["double", (l) => l.lost_signals_s],
      back_in_depot: ["int", (l) => l.back_in_depot],
      dwell_usual_s: ["double", (l) => l.dwell?.usual_s],
      dwell_mean_s: ["double", (l) => l.dwell?.mean_s],
      dwell_longest_s: ["double", (l) => l.dwell?.longest_s],
      dwell_longest_stop: ["text", (l) => l.dwell?.stop],
      energy_kwh: ["double", (l) => l.energy_use?.kwh],
      energy_km: ["double", (l) => l.energy_use?.km],
      kwh_per_km: ["double", (l) => l.energy_use?.kwh_per_km],
      battery_kwh: ["double", (l) => l.energy_use?.battery_kwh],
      min_charge_share: ["double", (l) => l.energy_use?.min_charge_share],
      ran_out: ["int", (l) => l.energy_use?.ran_out],
    }),
    table("events", result.events, {
      kind: ["text", (e) => e.kind],
      t_s: ["double", (e) => e.t],
      vehicle: ["text", (e) => e.vehicle],
      line_index: ["int", (e) => e.line],
      line: ["text", (e) => lineName.get(e.line)],
      geometry: ["point", (e) => e.lonlat],
    }),
    table("hotspots", result.hotspots ?? [], {
      kind: ["text", (h) => h.kind],
      street: ["text", (h) => h.name || null],
      lost_s: ["double", (h) => h.lost_s],
      lines: ["text", (h) => h.lines.map((i) => lineName.get(i) ?? `${i}`).join(", ")],
      geometry: ["point", (h) => h.lonlat],
    }),
  ];
  if (result.conflicts) {
    tables.push(
      table("conflicts", result.conflicts.places, {
        kind: ["text", (c) => c.kind],
        street: ["text", (c) => c.name || null],
        conflicts: ["int", (c) => c.n],
        rear_end: ["int", (c) => c.rear_end],
        merging: ["int", (c) => c.merging],
        crossing: ["int", (c) => c.crossing],
        other: ["int", (c) => c.other],
        lines: ["text", (c) => c.lines.map((i) => lineName.get(i) ?? `${i}`).join(", ")],
        geometry: ["point", (c) => c.lonlat],
      }),
    );
  }
  if (result.emissions) {
    const e = result.emissions;
    // The whole network first (no street name), then the streets with the most CO2.
    tables.push(
      table("car_emissions", [{ name: null as string | null, ...e.total }, ...e.streets], {
        street: ["text", (x) => x.name],
        emission_class: ["text", () => e.model],
        car_km: ["double", (x) => x.car_km],
        fuel_kg: ["double", (x) => x.fuel_kg],
        co2_kg: ["double", (x) => x.co2_kg],
        nox_g: ["double", (x) => x.nox_g],
        pm10_g: ["double", (x) => x.pm_g],
      }),
    );
  }
  const junctions = junctionTable(junctionRowsOf(result.junctions, result.run));
  if (junctions) tables.push(junctions);
  const prio = result.priority;
  if (prio?.lines.length) {
    // Signal priority: each line with and without it, and each approach of a light that gave it.
    tables.push(
      table("priority_lines", prio.lines, {
        line_index: ["int", (l) => l.index],
        line: ["text", (l) => l.name],
        priority_for: ["text", (l) => (l.when === "late" ? "late_vehicles" : "every_vehicle")],
        run_cycle_s: ["double", (l) => l.run_cycle_s],
        without_run_cycle_s: ["double", (l) => l.without_run_cycle_s],
        lost_signals_s: ["double", (l) => l.lost_signals_s],
        without_lost_signals_s: ["double", (l) => l.without_lost_signals_s],
        punctuality: ["double", (l) => l.punctuality],
        without_punctuality: ["double", (l) => l.without_punctuality],
        mean_delay_s: ["double", (l) => l.mean_delay_s],
        without_mean_delay_s: ["double", (l) => l.without_mean_delay_s],
        trips_run: ["int", (l) => l.trips_run],
        without_trips_run: ["int", (l) => l.without_trips_run],
      }),
    );
  }
  const fit = result.counts?.counts ?? [];
  if (fit.length) {
    // Traffic counts against a run whose cars came from a car matrix fitted to them (#286).
    tables.push(
      table("counts", fit, {
        count_id: ["text", (r) => r.id],
        name: ["text", (r) => r.name || null],
        kind: ["text", (r) => r.kind],
        towards_deg: ["double", (r) => r.towards_deg],
        from_s: ["double", (r) => r.from_s],
        to_s: ["double", (r) => r.to_s],
        counted_h: ["double", (r) => r.counted_h],
        modelled_h: ["double", (r) => r.modelled_h],
        geh: ["double", (r) => r.geh],
        geometry: ["point", (r) => r.lonlat],
      }),
    );
  }
  const corridors = result.corridors ?? [];
  const corridorLines = corridors.flatMap((c) => c.lines.map((l) => ({ c, l })));
  if (corridorLines.length) {
    // Corridor signal plans: each line's time through each corridor, each way, with and without the plan.
    tables.push(
      table("corridor_lines", corridorLines, {
        corridor: ["text", (r) => r.c.name],
        line_index: ["int", (r) => r.l.index],
        line: ["text", (r) => r.l.name],
        towards: [
          "text",
          (r) => (r.l.dir === "a" ? r.c.junctions.at(-1)?.name : r.c.junctions[0]?.name) || null,
        ],
        passes: ["int", (r) => r.l.passes],
        time_s: ["double", (r) => r.l.time_s],
        without_passes: ["int", (r) => r.l.without_passes],
        without_time_s: ["double", (r) => r.l.without_time_s],
      }),
    );
  }
  const corridorJunctions = corridors.flatMap((c) => c.junctions.map((j, i) => ({ c, j, i })));
  if (corridorJunctions.length) {
    tables.push(
      table("corridor_junctions", corridorJunctions, {
        corridor: ["text", (r) => r.c.name],
        cycle_s: ["double", (r) => r.c.cycle_s],
        order: ["int", (r) => r.i + 1],
        junction: ["text", (r) => r.j.name || null],
        at_m: ["double", (r) => r.j.at_m],
        planned: ["text", (r) => (r.j.planned ? "yes" : "no")],
        offset_s: ["double", (r) => r.j.offset_s],
        main_green_s: ["double", (r) => r.j.main_green_s],
        cross_green_s: ["double", (r) => r.j.cross_green_s],
        main_delay_s: ["double", (r) => r.j.main_delay_s],
        without_main_delay_s: ["double", (r) => r.j.without_main_delay_s],
        cross_delay_s: ["double", (r) => r.j.cross_delay_s],
        without_cross_delay_s: ["double", (r) => r.j.without_cross_delay_s],
        geometry: ["point", (r) => r.j.lonlat],
      }),
    );
  }
  const prioRows = (prio?.junctions ?? []).flatMap((j) => j.approaches.map((a) => ({ j, a })));
  if (prioRows.length) {
    tables.push(
      table("priority_junctions", prioRows, {
        junction_id: ["text", (r) => r.j.id],
        junction: ["text", (r) => r.j.name || null],
        calls: ["int", (r) => r.j.calls],
        green_extended: ["int", (r) => r.j.extended],
        green_extended_s: ["double", (r) => r.j.extended_s],
        early_green: ["int", (r) => r.j.early],
        phases_inserted: ["int", (r) => r.j.inserted],
        junction_delay_s: ["double", (r) => r.j.delay_s],
        without_junction_delay_s: ["double", (r) => r.j.without_delay_s],
        approach: ["text", (r) => r.a.street],
        approach_from_deg: ["int", (r) => r.a.from_deg],
        delay_s: ["double", (r) => r.a.delay_s],
        without_delay_s: ["double", (r) => r.a.without_delay_s],
        geometry: ["point", (r) => r.j.lonlat],
      }),
    );
  }
  if (replay) {
    const names = new Map(replay.lines.map((l) => [l.index, l.name]));
    const samples: { v: Replay["vehicles"][number]; i: number }[] = [];
    const stops: { v: Replay["vehicles"][number]; i: number }[] = [];
    // Four numbers per stop in replays made before stops were recorded, five since (`callStride`).
    const stride = callStride(replay);
    for (const v of replay.vehicles) {
      if (v.f0 >= 0) for (let i = 0; i + 4 < v.s.length; i += 5) samples.push({ v, i });
      for (let i = 0; i + 3 < (v.st?.length ?? 0); i += stride) stops.push({ v, i });
    }
    const reached = (x: number) => (x >= 0 ? x : null);
    tables.push(
      table("trajectories", samples, {
        vehicle: ["text", ({ v }) => v.id],
        line_index: ["int", ({ v }) => v.line],
        line: ["text", ({ v }) => names.get(v.line)],
        t_s: ["double", ({ v, i }) => replay.begin + (v.f0 + i / 5) * replay.frame_s],
        speed_kmh: ["double", ({ v, i }) => v.s[i + 3]],
        heading_deg: ["double", ({ v, i }) => v.s[i + 2]],
        charge_pct: ["double", ({ v, i }) => reached(v.s[i + 4]!)],
        geometry: ["point", ({ v, i }) => [v.s[i]! / 1e5, v.s[i + 1]! / 1e5]],
      }),
      table("stop_times", stops, {
        vehicle: ["text", ({ v }) => v.id],
        line_index: ["int", ({ v }) => v.line],
        line: ["text", ({ v }) => names.get(v.line)],
        stop_seq: ["int", ({ i }) => i / stride + 1],
        kind: ["text", ({ v, i }) => STOP_KINDS[v.st![i + 3]!] ?? null],
        planned_departure_s: ["double", ({ v, i }) => v.st![i]],
        arrival_s: ["double", ({ v, i }) => reached(v.st![i + 1]!)],
        departure_s: ["double", ({ v, i }) => reached(v.st![i + 2]!)],
        // Late (positive) or early leaving the stop; unknown when the vehicle did not get there.
        delay_s: ["double", ({ v, i }) => (v.st![i + 2]! >= 0 ? v.st![i + 2]! - v.st![i]! : null)],
      }),
    );
  }
  return tables.filter((t) => (t.columns[0]?.values.length ?? 0) > 0);
}
