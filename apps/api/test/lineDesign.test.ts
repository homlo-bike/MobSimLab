import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/agents/wasm", () => ({
  streetLineDefaults: async () => ({ profile: '{"max_speed_kmh":50}', rules: '{"turns":true}' }),
  newStreetLineEditor: async () => {
    throw new Error("not in unit tests");
  },
}));

import { summariseResult } from "../src/agents/run.tools";
import { projectValues } from "../src/agents/values";
import {
  type DesignedLine,
  endsName,
  type LineDesignResult,
  lineDesignParams,
  newScenario,
  nextLineColor,
  NO_ROUTE,
  savedLine,
  STREET_LINE_COLORS,
  workerSettings,
} from "../src/simulation/line-design";
import { LineDesignService, MAX_SCENARIOS, stopTiles } from "../src/simulation/line-design.service";
import type { RunDetail } from "../src/simulation/runs.service";

const DEMAND = "33333333-3333-4333-8333-333333333333";
const PROJECT = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";

const line = (
  id: string,
  stops: [number, number][] = [
    [8.54, 47.37],
    [8.55, 47.375],
    [8.56, 47.38],
  ],
): DesignedLine => ({
  id,
  candidate: 0,
  stops,
  headway_min: 10,
  off_peak_headway_min: 20,
  length_km: 3.1,
  run_min: 9,
  cycle_min: 28,
  vehicles: 3,
  vehicle_hours_day: 58,
  operating_cost_year: 900_000,
  trips_between_ends: 400,
});

const metrics = {
  journey_min: 30,
  transfers_per_transit_trip: 0.3,
  transit_share_pct: 20,
  coverage_pct: 70,
  operating_cost_year: 1_800_000,
  fleet: 6,
  fleet_with_spares: 7,
  vehicle_hours_day: 116,
  route_km: 6.2,
};

const result = (keep = true): LineDesignResult =>
  ({
    version: 1,
    currency: "CHF",
    period: "am",
    mode: "bus",
    keep_existing: keep,
    trips: 3000,
    trips_by_period: { am: 1000, md: 1000, pm: 1000 },
    zones: 10,
    candidates: 24,
    reference: null,
    cost_scale: 1,
    notes: [],
    evaluated: 400,
    options: [
      {
        rank: 1,
        score: 0.2,
        parts: { time: 0.1, transfers: 0.2, coverage: 0.3, cost: 0.2 },
        metrics,
        lines: [line("L1"), line("L2")],
      },
      {
        rank: 2,
        score: 0.3,
        parts: { time: 0.2, transfers: 0.2, coverage: 0.4, cost: 0.4 },
        metrics,
        lines: [line("L1")],
      },
    ],
  }) as unknown as LineDesignResult;

describe("line design parameters", () => {
  it("fills defaults and needs a limit and a weight above 0", () => {
    const p = lineDesignParams.parse({ demandRunId: DEMAND, fleetLimit: 10 });
    expect(p).toMatchObject({
      mode: "bus",
      keepExisting: true,
      costLimit: null,
      options: 5,
      maxLines: 12,
      seed: 1,
    });
    expect(p.weights).toEqual({ time: 1, transfers: 1, coverage: 1, cost: 1 });
    expect(lineDesignParams.safeParse({ demandRunId: DEMAND }).success).toBe(false);
    expect(
      lineDesignParams.safeParse({
        demandRunId: DEMAND,
        costLimit: 1e6,
        weights: { time: 0, transfers: 0, coverage: 0, cost: 0 },
      }).success,
    ).toBe(false);
    expect(lineDesignParams.safeParse({ demandRunId: DEMAND, fleetLimit: 10, mode: "tram" }).success).toBe(
      false,
    );
    expect(
      lineDesignParams.safeParse({ demandRunId: DEMAND, fleetLimit: 10, headwaysMin: [0.5] }).success,
    ).toBe(false);
  });

  it("gives the worker the planner's choices and the mode's values, headways sorted once each", () => {
    const p = lineDesignParams.parse({ demandRunId: DEMAND, fleetLimit: 10, headwaysMin: [15, 5, 10, 5] });
    const v = projectValues(null);
    const s = workerSettings(p, v) as {
      headways_min: number[];
      values: Record<string, number>;
      demand_run_id: string;
    };
    expect(s.demand_run_id).toBe(DEMAND);
    expect(s.headways_min).toEqual([5, 10, 15]);
    expect(s.values.dwell_s).toBe(v.modes.bus.dwell_s);
    expect(s.values.opex_vehicle_hour_usd).toBe(v.modes.bus.opex_vehicle_hour);
    expect(s.values.service_hours).toBe(19.5);
    expect(s.values.days_per_year).toBe(v.days_per_year);
  });
});

describe("designed lines as street lines", () => {
  it("makes a street line with end stops at both ends, the option's headways and no route fingerprint", () => {
    const d = { profile: { a: 1 }, rules: { b: 2 }, dwellS: 20, layoverMin: 5 };
    const s = savedLine(line("L1"), "Main", "#b91c1c", d, null) as Record<string, Loose>;
    expect(s.points.map((p: { kind: string }) => p.kind)).toEqual(["end_stop", "stop", "end_stop"]);
    expect(s.timing).toMatchObject({
      headwayMin: 10,
      offPeakHeadwayMin: 20,
      dwellS: 20,
      firstMin: 300,
      lastMin: 1470,
    });
    expect(s.view).toBe(NO_ROUTE);
    expect(s.depotAuto).toBe(true);
    expect(s.routedWith).toBeUndefined();
  });

  it("names a line after its end stops' streets and picks colours no line uses", () => {
    expect(endsName({ points: [{ name: "Bahnhofstrasse" }, { name: null }, { name: "Seefeld" }] })).toBe(
      "Bahnhofstrasse – Seefeld",
    );
    expect(endsName({ points: [{ name: "" }, { name: "Seefeld" }] })).toBeNull();
    expect(endsName(null)).toBeNull();
    expect(nextLineColor(["#B91C1C"])).toBe(STREET_LINE_COLORS[1]);
    expect(nextLineColor([...STREET_LINE_COLORS])).toBe(STREET_LINE_COLORS[0]);
  });

  it("makes a scenario with a copy of the railway and the lines", () => {
    const s = newScenario("  ", { tracks: [] }, [{ id: "x" }]);
    expect(s.name).toBe("Line design");
    expect(s.railway).toEqual({ tracks: [] });
    expect(s.streetLines).toEqual({ lines: [{ id: "x" }] });
  });

  it("loads the tiles under the stops and along the legs between them", () => {
    const near = stopTiles([[8.54, 47.37]]);
    expect(near).toHaveLength(1);
    const long = stopTiles([
      [8.4, 47.37],
      [8.7, 47.37],
    ]);
    expect(long.length).toBeGreaterThan(5);
    expect(
      stopTiles(
        [
          [0, 0],
          [10, 0],
        ],
        7,
      ),
    ).toHaveLength(7);
  });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

function service(opts: {
  run?: { kind: string; result: unknown } | null;
  scenarios?: unknown[];
  conflicts?: number;
}) {
  const db = {
    selectFrom: () => ({
      select: () => ({
        where: () => ({ where: () => ({ executeTakeFirst: async () => opts.run ?? undefined }) }),
      }),
    }),
  };
  let conflicts = opts.conflicts ?? 0;
  const saves: { kind: string; doc: Loose; base: number | null }[] = [];
  const projects = {
    authorize: vi.fn(async () => undefined),
    drawings: vi.fn(async (_a: unknown, _p: string, kind?: string) => {
      if (kind === "scenarios")
        return { scenarios: { doc: { scenarios: opts.scenarios ?? [] }, version: 4 } };
      if (kind === "railway") return { railway: { doc: { tracks: ["t"] }, version: 2 } };
      return { "street-lines": { doc: { lines: [{ id: "old", color: "#b91c1c" }] }, version: 9 } };
    }),
    saveDrawing: vi.fn(async (_a: unknown, _p: string, kind: string, doc: Loose, base: number | null) => {
      if (conflicts-- > 0) throw new ConflictException("someone else saved");
      saves.push({ kind, doc, base });
      return { version: 5 };
    }),
  };
  const s = new LineDesignService(db as Loose, projects as Loose, {} as Loose);
  s.router = async (_p, stops) =>
    stops[0]![0] === 0 ? null : { points: stops.map((_, i) => ({ name: i === 0 ? "A" : "B" })) };
  return { s, saves, projects };
}

const actor = { id: "u1" } as Loose;

describe("saving line design options as scenarios", () => {
  it("adds the kept street lines and the routed new ones, one scenario per option", async () => {
    const { s, saves } = service({ run: { kind: "line_design", result: result(true) } });
    const out = await s.saveOptions(actor, PROJECT, RUN, [1, 2, 1], ["Best"]);
    expect(out.version).toBe(5);
    expect(out.scenarios.map((x) => [x.name, x.option, x.lines, x.unrouted])).toEqual([
      ["Best", 1, 2, 0],
      ["Line design option 2", 2, 1, 0],
    ]);
    const saved = saves[0]!;
    expect(saved.kind).toBe("scenarios");
    expect(saved.base).toBe(4);
    const first = saved.doc.scenarios[0];
    expect(first.railway).toEqual({ tracks: ["t"] });
    expect(first.streetLines.lines.map((l: { id: string }) => l.id)[0]).toBe("old");
    expect(first.streetLines.lines).toHaveLength(3);
    expect(first.streetLines.lines[1].name).toBe("A – B");
    expect(first.streetLines.lines[1].color).not.toBe("#b91c1c");
  });

  it("leaves the street lines out for a design from scratch and counts lines it could not route", async () => {
    const r = result(false);
    r.options[0]!.lines[1] = line("L2", [
      [0, 0],
      [0.01, 0],
    ]);
    const { s, saves } = service({ run: { kind: "line_design", result: r } });
    const out = await s.saveOptions(actor, PROJECT, RUN, [1]);
    expect(out.scenarios[0]).toMatchObject({ lines: 2, unrouted: 1 });
    const lines = saves[0]!.doc.scenarios[0].streetLines.lines;
    expect(lines).toHaveLength(2);
    expect(lines[1].name).toBe("L2");
    expect(lines[1].view).toEqual(NO_ROUTE);
  });

  it("tries again when someone else saved the scenarios at the same moment", async () => {
    const { s, saves, projects } = service({ run: { kind: "line_design", result: result() }, conflicts: 1 });
    await s.saveOptions(actor, PROJECT, RUN, [1]);
    expect(projects.saveDrawing).toHaveBeenCalledTimes(2);
    expect(saves).toHaveLength(1);
  });

  it("refuses other runs, unknown options and more scenarios than the project keeps", async () => {
    await expect(service({ run: null }).s.saveOptions(actor, PROJECT, RUN, [1])).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service({ run: { kind: "demand", result: {} } }).s.saveOptions(actor, PROJECT, RUN, [1]),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service({ run: { kind: "line_design", result: result() } }).s.saveOptions(actor, PROJECT, RUN, [9]),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service({ run: { kind: "line_design", result: null } }).s.saveOptions(actor, PROJECT, RUN, [1]),
    ).rejects.toBeInstanceOf(BadRequestException);
    const full = Array.from({ length: MAX_SCENARIOS }, (_, i) => ({ id: `s${i}` }));
    await expect(
      service({ run: { kind: "line_design", result: result() }, scenarios: full }).s.saveOptions(
        actor,
        PROJECT,
        RUN,
        [1],
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe("line design results for agents", () => {
  it("lists the options with their numbers and points to saving them", () => {
    const r = {
      id: RUN,
      kind: "line_design",
      status: "done",
      result: result(),
    } as unknown as RunDetail;
    const out = summariseResult(r) as Loose;
    expect(out.options).toHaveLength(2);
    expect(out.options[0].rank).toBe(1);
    expect(out.next).toMatch(/save_line_design_options/);
  });
});
