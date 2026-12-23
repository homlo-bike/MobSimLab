import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { ridershipInput, takenDwellPlan } from "../src/simulation/runs.controller";
import { simulationTiles } from "../src/simulation/runs.service";
import { dwellPlan } from "../src/simulation/sim-lab";

const actor = { userId: "u1" } as never;
const built = (over: Record<string, unknown> = {}) => ({
  bundle: '{"version":1}',
  values: { a: 1 },
  summary: { zones: 1, stops: 2, lines: 1 },
  problem: null,
  notes: [],
  ...over,
});

describe("the Ridership step of a simulation", () => {
  it("puts the street lines' tiles first and adds each zone tile not already there", () => {
    const road: [number, number][] = [
      [1, 1],
      [1, 2],
    ];
    const zones: [number, number][] = [
      [1, 2],
      [3, 3],
    ];
    expect(simulationTiles(road, zones)).toEqual([
      [1, 1],
      [1, 2],
      [3, 3],
    ]);
    expect(simulationTiles([], zones)).toEqual(zones);
  });

  it("runs the quick model for one period and the full model for a full simulation", async () => {
    const runs = { demandRun: async () => built({ gbfsUrl: "https://x/gbfs.json" }) as never };
    const period = await ridershipInput(runs, actor, "p", "period");
    expect(period.demand).toEqual({
      bundle: '{"version":1}',
      values: { a: 1 },
      quick: true,
      gbfsUrl: "https://x/gbfs.json",
    });
    const full = await ridershipInput(runs, actor, "p", "full");
    expect(full.demand?.quick).toBe(false);
    expect(full.ridershipNote).toBeUndefined();
  });

  it("gives a note instead of the demand input when the project cannot be modelled", async () => {
    const missing = { demandRun: async () => built({ problem: "no zones" }) as never };
    expect(await ridershipInput(missing, actor, "p", "full")).toEqual({ ridershipNote: "no zones" });
    const bad = {
      demandRun: async () => {
        throw new BadRequestException("the demand run could not be built: no stations");
      },
    };
    // The builder's own messages can carry inner detail: only a general note is kept with the run.
    expect(await ridershipInput(bad, actor, "p", "full")).toEqual({
      ridershipNote: "the demand model's input could not be built",
    });
  });

  it("holds the input to the limits of a demand run", async () => {
    const odd = { demandRun: async () => built({ values: { "Bad Key": 1 } }) as never };
    const out = await ridershipInput(odd, actor, "p", "full");
    expect(out.demand).toBeUndefined();
    expect(out.ridershipNote).toBe("the demand model's input is not valid (values.Bad Key)");
  });

  it("passes the observed figures on for calibration", async () => {
    const observed = { mean_car_km: 7 };
    const runs = { demandRun: async () => built({ observed }) as never };
    expect((await ridershipInput(runs, actor, "p", "full")).demand?.observed).toEqual(observed);
  });

  it("keeps inner errors out of the note and lets a busy server refuse the start", async () => {
    const broken = {
      demandRun: async () => {
        throw new Error("connection to 10.0.0.5 refused");
      },
    };
    const out = await ridershipInput(broken, actor, "p", "full");
    expect(out.ridershipNote).toBe("the demand model's input could not be built");
    const busy = {
      demandRun: async () => {
        throw new ServiceUnavailableException("busy");
      },
    };
    await expect(ridershipInput(busy, actor, "p", "full")).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe("the dwell plan a simulation sends with Ridership on", () => {
  const line = {
    id: "M1",
    sequences: [["A", "B"]],
    loop: false,
    boardings: { A: 100 },
    own: [],
    lines_at: { A: 1, B: 1 },
    train_length_m: 60,
    usual_s: 20,
    model: { door_s: 5, board_s: 1.5, alight_s: 1.2, channels_per_100m: 8, peaking: 1.3 },
    first_s: 18000,
    last_s: 86400,
    peak_headway_s: 300,
    offpeak_headway_s: 600,
  };
  const plan = {
    window: { from_s: 25200, to_s: 32400 },
    shares: { peak_hour: 0.1, peak_direction: 0.6 },
    day: { first_s: 18000, last_s: 86400, peaks: [[25200, 32400]] },
    lines: [line],
  };

  it("takes the page's plan and refuses anything else in it", () => {
    expect(dwellPlan.safeParse(plan).success).toBe(true);
    expect(dwellPlan.safeParse({ ...plan, lines: [{ ...line, script: "x" }] }).success).toBe(false);
    expect(dwellPlan.safeParse({ ...plan, lines: [{ ...line, usual_s: -1 }] }).success).toBe(false);
    expect(dwellPlan.safeParse({ ...plan, shares: { peak_hour: 2, peak_direction: 0.6 } }).success).toBe(
      false,
    );
  });

  it("drops a plan it cannot take instead of refusing the simulation", () => {
    expect(takenDwellPlan(undefined)).toBeUndefined();
    expect(takenDwellPlan(plan)).toEqual(plan);
    expect(takenDwellPlan({ ...plan, lines: [{ ...line, usual_s: -1 }] })).toBeUndefined();
    expect(takenDwellPlan("not a plan")).toBeUndefined();
  });
});
