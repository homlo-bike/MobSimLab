import { fillGaps, smoothGround } from "../src/terrain/smooth";
import { describe, expect, it } from "vitest";
import {
  MAX_ROAD_TILES,
  roadParams,
  roadScenario,
  roadTiles,
  tileOf,
  type RoadScenario,
  withHeights,
} from "../src/simulation/road";

const LEG = {
  coords: [
    [8.54, 47.37],
    [8.55, 47.37],
  ] as [number, number][],
  time_s: 120,
};

function scenario(over: Partial<RoadScenario> = {}): RoadScenario {
  return {
    driving_side: "right",
    lines: [
      {
        index: 0,
        name: "Bus 1",
        mode: "bus",
        color: "#d2392c",
        vehicle: {
          length_m: 12,
          width_m: 2.55,
          max_speed_kmh: 80,
          weight_t: 19,
          energy: "battery",
          battery_kwh: 350,
          hvac_kw: 12,
        },
        dwell_s: 20,
        layover_s: 300,
        points: [
          { name: "A", kind: "end_stop", lonlat: [8.54, 47.37] },
          { name: "B", kind: "end_stop", lonlat: [8.55, 47.37] },
        ],
        legs: [LEG, { ...LEG, coords: [...LEG.coords].reverse() }],
        departures: [25200, 25800],
        pull_out: null,
        pull_in: null,
        depot: null,
      },
    ],
    depots: [],
    streets: [{ way: 110, bus_lane: true, cars_morning_peak: 900 }],
    traffic: {
      defaults: { trunk: 1500, primary: 900, secondary: 600, tertiary: 300, local: 50 },
      off_peak_share: 0.6,
      peaks: [
        [25200, 32400],
        [57600, 68400],
      ],
    },
    trolley_charge_kw: 120,
    ...over,
  };
}

describe("road run settings", () => {
  it("takes a period with warm-up and seed", () => {
    expect(roadParams.safeParse({ from_s: 25200, to_s: 32400, warmup_s: 1800, seed: 3 }).success).toBe(true);
  });

  it("takes a second peak after the first, and refuses one that overlaps it or ends before it starts", () => {
    const morning = { from_s: 7 * 3600, to_s: 9 * 3600 };
    expect(roadParams.safeParse({ ...morning, second: { from_s: 16 * 3600, to_s: 18 * 3600 } }).success).toBe(
      true,
    );
    expect(roadParams.safeParse({ ...morning, second: { from_s: 8 * 3600, to_s: 10 * 3600 } }).success).toBe(
      false,
    );
    expect(roadParams.safeParse({ ...morning, second: { from_s: 18 * 3600, to_s: 16 * 3600 } }).success).toBe(
      false,
    );
  });

  it("refuses a period that ends before it starts or is longer than 12 hours", () => {
    expect(roadParams.safeParse({ from_s: 32400, to_s: 25200 }).success).toBe(false);
    expect(roadParams.safeParse({ from_s: 0, to_s: 13 * 3600 }).success).toBe(false);
    expect(roadParams.safeParse({ from_s: 0, to_s: 3600, warmup_s: 3 * 3600 }).success).toBe(false);
    expect(roadParams.safeParse({ from_s: 0, to_s: 3600, extra: 1 }).success).toBe(false);
  });
});

describe("road scenario", () => {
  it("takes what the simulator panel builds", () => {
    expect(roadScenario.safeParse(scenario()).success).toBe(true);
  });

  it("keeps the vehicle's sections for the replay, and refuses ones out of range", () => {
    const base = scenario();
    const line = base.lines[0]!;
    const sec = {
      lengthM: 9.7,
      widthM: 2.55,
      pivotsM: [1.9, 8.5],
      hung: false,
      cabFront: true,
      cabRear: false,
      jointToNext: "articulation" as const,
      gapToNextM: 0.6,
    };
    const ok = {
      ...base,
      lines: [{ ...line, vehicle: { ...line.vehicle, sections: [sec, { ...sec, jointToNext: null }] } }],
    };
    const parsed = roadScenario.safeParse(ok);
    expect(parsed.success && parsed.data.lines[0]!.vehicle.sections).toHaveLength(2);
    const bad = (s: object) => ({
      ...base,
      lines: [{ ...line, vehicle: { ...line.vehicle, sections: [s] } }],
    });
    expect(roadScenario.safeParse(bad({ ...sec, lengthM: 500 })).success).toBe(false);
    expect(roadScenario.safeParse(bad({ ...sec, jointToNext: "glue" })).success).toBe(false);
    expect(roadScenario.safeParse(bad({ ...sec, extra: 1 })).success).toBe(false);
  });

  it("takes the railway's level crossings with their closures, and refuses odd ones", () => {
    const lc = {
      id: "lc1-111-0",
      way: 111,
      street: "Main Street",
      lonlat: [8.54, 47.37],
      protection: "barriers",
      closures: [
        [25200, 25260],
        [25800, 25860],
      ],
    };
    expect(roadScenario.safeParse({ ...scenario(), level_crossings: [lc] }).success).toBe(true);
    expect(
      roadScenario.safeParse({ ...scenario(), level_crossings: [{ ...lc, protection: "path_gates" }] })
        .success,
    ).toBe(false);
    expect(
      roadScenario.safeParse({ ...scenario(), level_crossings: [{ ...lc, closures: [[-1, 60]] }] }).success,
    ).toBe(false);
  });

  it("takes the railway whose trams run in the streets, and refuses odd ones", () => {
    const trams = { topology: '{"street_running":[]}', lines: '{"lines":[]}', params: { min_buffer_s: 20 } };
    expect(roadScenario.safeParse({ ...scenario(), trams }).success).toBe(true);
    expect(roadScenario.safeParse({ ...scenario(), trams: { ...trams, lines: "" } }).success).toBe(false);
    expect(roadScenario.safeParse({ ...scenario(), trams: { ...trams, extra: 1 } }).success).toBe(false);
    // The rail settings are bounded as in every rail run.
    expect(
      roadScenario.safeParse({ ...scenario(), trams: { ...trams, params: { min_buffer_s: 1e300 } } }).success,
    ).toBe(false);
    expect(
      roadScenario.safeParse({ ...scenario(), trams: { ...trams, params: { not_a_setting: 1 } } }).success,
    ).toBe(false);
    // A simulation's road scenario asks for its own railway.
    expect(roadScenario.safeParse({ ...scenario(), trams: { from_rail: true } }).success).toBe(true);
    expect(roadScenario.safeParse({ ...scenario(), trams: { from_rail: false } }).success).toBe(false);
    const big = "x".repeat(8 * 1024 * 1024 + 1);
    expect(roadScenario.safeParse({ ...scenario(), trams: { ...trams, topology: big } }).success).toBe(false);
  });

  it("takes the cars' emission class and the conflict limits, and refuses others", () => {
    const ok = { ...scenario(), car_emission_class: "HBEFA4/PC_diesel_Euro-6d" };
    expect(roadScenario.safeParse(ok).success).toBe(true);
    expect(
      roadScenario.safeParse({ ...ok, conflicts: { ttc_s: 1.5, drac_mps2: 3.4, pet_s: 2 } }).success,
    ).toBe(true);
    expect(roadScenario.safeParse({ ...ok, car_emission_class: "PHEMlight/PKW_G_EU4" }).success).toBe(false);
    expect(roadScenario.safeParse({ ...ok, car_emission_class: 'HBEFA4/PC_"><x' }).success).toBe(false);
    expect(roadScenario.safeParse({ ...ok, conflicts: { ttc_s: 1.5 } }).success).toBe(false);
    expect(roadScenario.safeParse({ ...ok, conflicts: { ttc_s: 0, drac_mps2: 3.4, pet_s: 2 } }).success).toBe(
      false,
    );
  });

  it("takes the junction report's values and the second peak's lines, and refuses values out of range", () => {
    const values = {
      saturation_pcphpl: 1900,
      left_factor: 0.95,
      right_factor: 0.85,
      lost_s: 4,
      bus_pce: 2,
      allway_headway_s: 4,
    };
    const ok = { ...scenario(), junction_report: values, second: { lines: scenario().lines } };
    expect(roadScenario.safeParse(ok).success).toBe(true);
    expect(roadScenario.safeParse({ ...ok, junction_report: { ...values, left_factor: 2 } }).success).toBe(
      false,
    );
    expect(roadScenario.safeParse({ ...ok, junction_report: { ...values, extra: 1 } }).success).toBe(false);
  });

  it("takes each line's dwells from passengers with one per point", () => {
    const ok = scenario();
    const n = ok.lines[0]!.points.length;
    (ok.lines[0] as Record<string, unknown>).stop_dwells = [
      { hour_s: 7 * 3600, dwell_s: new Array(n).fill(30) },
    ];
    expect(roadScenario.safeParse(ok).success).toBe(true);
    const bad = scenario();
    (bad.lines[0] as Record<string, unknown>).stop_dwells = [{ hour_s: 7 * 3600, dwell_s: [30] }];
    expect(roadScenario.safeParse(bad).success).toBe(false);
  });

  it("takes signal priority for lines and junctions with its values, and refuses unknown actions", () => {
    const values = {
      detect_m: 100,
      max_extension_s: 15,
      min_green_s: 7,
      insert_green_s: 8,
      yellow_s: 3,
      late_s: 120,
    };
    const ok = { ...scenario(), signal_priority: values };
    (ok.lines[0] as Record<string, unknown>).signal_priority = { when: "late", actions: ["extend", "early"] };
    (ok as Record<string, unknown>).junctions = [
      { nodes: [1], signal_priority: { mode: "own", actions: ["insert"], detect_m: 80 } },
      { nodes: [2], signal_priority: { mode: "off" } },
    ];
    expect(roadScenario.safeParse(ok).success).toBe(true);
    const bad = structuredClone(ok);
    (bad.lines[0] as Record<string, unknown>).signal_priority = { when: "late", actions: ["skip"] };
    expect(roadScenario.safeParse(bad).success).toBe(false);
    expect(roadScenario.safeParse({ ...ok, signal_priority: { ...values, detect_m: 5 } }).success).toBe(
      false,
    );
  });

  it("takes the corridors' signal plans, and refuses a corridor of one junction or an unknown field", () => {
    const junction = (n: number, offset: number) => ({
      nodes: [n],
      main: [10, 11],
      main_green_s: 40,
      cross_green_s: 24,
      offset_s: offset,
    });
    const corridor = {
      name: "Main",
      cycle_s: 74,
      weight_a: 0.5,
      junctions: [junction(1, 0), junction(2, 18)],
    };
    const ok = { ...scenario(), signal_plan: { corridors: [corridor] } };
    expect(roadScenario.safeParse(ok).success).toBe(true);
    const one = { ...corridor, junctions: [junction(1, 0)] };
    expect(roadScenario.safeParse({ ...ok, signal_plan: { corridors: [one] } }).success).toBe(false);
    const extra = { ...corridor, colour: "red" };
    expect(roadScenario.safeParse({ ...ok, signal_plan: { corridors: [extra] } }).success).toBe(false);
  });

  it("takes a car matrix from a demand run or uploaded, with traffic counts, and refuses bad ones", () => {
    const base = scenario();
    const withTraffic = (t: object) => ({ ...base, traffic: { ...base.traffic, ...t } });
    const count = {
      id: "c1",
      kind: "street",
      way: 110,
      lonlat: [8.54, 47.37],
      towards_deg: 90,
      from_s: 25_200,
      to_s: 28_800,
      cars: 800,
    };
    const run = { demand_run_id: "6b1c7c1e-3f0a-4b8e-9d1a-2f4c5b6a7d8e" };
    expect(roadScenario.safeParse(withTraffic({ matrix: run, counts: [count] })).success).toBe(true);
    const upload = {
      zones: [
        { id: "A", lonlat: [8.5, 47.3] },
        { id: "B", lonlat: [8.6, 47.3] },
      ],
      trips: [[0, 1, 120]],
    };
    expect(roadScenario.safeParse(withTraffic({ matrix: upload, reroute_period_s: 60 })).success).toBe(true);
    expect(roadScenario.safeParse(withTraffic({ matrix: { demand_run_id: "x" } })).success).toBe(false);
    expect(roadScenario.safeParse(withTraffic({ matrix: { ...upload, trips: [[0, 1, -5]] } })).success).toBe(
      false,
    );
    expect(roadScenario.safeParse(withTraffic({ counts: [{ ...count, kind: "lane" }] })).success).toBe(false);
  });

  it("needs a leg for every point and at least one line", () => {
    const bad = scenario();
    bad.lines[0]!.legs = [LEG];
    expect(roadScenario.safeParse(bad).success).toBe(false);
    expect(roadScenario.safeParse(scenario({ lines: [] })).success).toBe(false);
  });

  it("takes a street laid out section by section, and refuses an unknown road user", () => {
    const laid = scenario({
      streets: [
        {
          way: 110,
          sections: [
            { kind: "lane", users: ["walk"], width: 3 },
            { kind: "lane", users: ["bus", "taxi"], dir: "backward", width: 3.3 },
            { kind: "green", width: 2.5, style: "trees" },
            { kind: "lane", users: ["car", "bus"], dir: "forward", width: 3.1 },
          ],
        },
      ],
    });
    expect(roadScenario.safeParse(laid).success).toBe(true);
    const bad = scenario({
      streets: [{ way: 110, sections: [{ kind: "lane", users: ["horse" as "car"], width: 3 }] }],
    });
    expect(roadScenario.safeParse(bad).success).toBe(false);
  });

  it("refuses an unknown vehicle energy", () => {
    const bad = scenario();
    (bad.lines[0]!.vehicle as { energy: string }).energy = "hydrogen";
    expect(roadScenario.safeParse(bad).success).toBe(false);
  });
});

describe("road tiles", () => {
  it("covers the lines with room around them", () => {
    const tiles = roadTiles(scenario());
    expect(tiles.length).toBeGreaterThan(0);
    const [x, y] = tileOf(8.545, 47.37);
    expect(tiles).toContainEqual([x, y]);
    // 600 m of room: a point 500 m west of the line is in one of the tiles.
    const west = tileOf(8.54 - 500 / (111_320 * Math.cos((47.37 * Math.PI) / 180)), 47.37);
    expect(tiles).toContainEqual(west);
  });

  it("covers the depots too", () => {
    const s = scenario({
      depots: [
        {
          id: "d1",
          name: "North",
          network: { nodes: [{ id: "n1", lonlat: [8.6, 47.4] }], edges: [] },
          lanes: [],
          assignments: [],
        },
      ],
    });
    expect(roadTiles(s)).toContainEqual(tileOf(8.6, 47.4));
  });

  it("takes only the tiles along the routes, not the whole box around a city's lines", () => {
    // Two lines 30 km apart, west and east of a city, and a 30 km airport line between them.
    const base = scenario().lines[0]!;
    const at = (lon: number, lat: number): [number, number] => [lon, lat];
    const lineOf = (index: number, a: [number, number], b: [number, number]) => ({
      ...base,
      index,
      legs: [
        { coords: [a, b], time_s: 600 },
        { coords: [b, a], time_s: 600 },
      ],
    });
    const s = scenario({
      lines: [
        lineOf(0, at(36.1, 33.4), at(36.1, 33.7)),
        lineOf(1, at(36.5, 33.4), at(36.5, 33.7)),
        lineOf(2, at(36.1, 33.5), at(36.5, 33.5)),
      ],
    });
    const tiles = roadTiles(s);
    const [x0, y0] = tileOf(36.1, 33.7);
    const [x1, y1] = tileOf(36.5, 33.4);
    const box = (x1 - x0 + 1) * (y1 - y0 + 1);
    expect(tiles.length).toBeLessThan(box / 2);
    expect(tiles.length).toBeLessThanOrEqual(MAX_ROAD_TILES);
    // Every tile the long straight airport leg crosses is in, though the leg has only its two ends.
    for (let k = 0; k <= 40; k++) expect(tiles).toContainEqual(tileOf(36.1 + (0.4 * k) / 40, 33.5));
    // A tile far from every line is left out.
    expect(tiles).not.toContainEqual(tileOf(36.3, 33.65));
    // Each tile once, north to south and west to east.
    expect(new Set(tiles.map(([x, y]) => `${x}/${y}`)).size).toBe(tiles.length);
    const sorted = [...tiles].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    expect(tiles).toEqual(sorted);
  });
});

describe("road run ground heights", () => {
  it("gives every node of a street tile its height, leaving out nodes without one", async () => {
    const xml =
      '<osm><node id="1" lat="47.37" lon="8.54"/>' +
      '<node id="2" lat="47.38" lon="8.55"><tag k="highway" v="traffic_signals"/></node>' +
      '<node id="3" lat="47.39" lon="8.56"/><way id="9"><nd ref="1"/></way></osm>';
    const asked: [number, number][][] = [];
    const out = await withHeights(xml, async (p) => {
      asked.push(p);
      return [412.34, 415, null];
    });
    expect(asked).toEqual([
      [
        [8.54, 47.37],
        [8.55, 47.38],
        [8.56, 47.39],
      ],
    ]);
    expect(out).toContain('<node id="1" lat="47.37" lon="8.54"><tag k="ele" v="412.3"/></node>');
    expect(out).toContain(
      '<node id="2" lat="47.38" lon="8.55"><tag k="ele" v="415.0"/><tag k="highway" v="traffic_signals"/></node>',
    );
    expect(out).toContain('<node id="3" lat="47.39" lon="8.56"/>');
    expect(out).toContain('<way id="9"><nd ref="1"/></way>');
  });

  it("takes a building out of a street's ground, as the rail profile does (data plan 1e)", async () => {
    // A street 400 m long due east, nodes every 100 m; GLO-30 reads 25 m more over a 30 m wide building beside it.
    const lon = (m: number) => 8.5 + m / (111_320 * Math.cos((47.4 * Math.PI) / 180));
    const nodes = [0, 100, 200, 300, 400]
      .map((m, i) => `<node id="${i + 1}" lat="47.4" lon="${lon(m).toFixed(7)}"/>`)
      .join("");
    const xml = `<osm>${nodes}<way id="9"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="5"/></way></osm>`;
    const metres = (p: [number, number]) => (p[0] - 8.5) * 111_320 * Math.cos((47.4 * Math.PI) / 180);
    const out = await withHeights(xml, async (pts) =>
      pts.map((p) => (Math.abs(metres(p) - 200) <= 15 ? 45 : 20)),
    );
    expect([...out.matchAll(/k="ele" v="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "20.0",
      "20.0",
      "20.0",
      "20.0",
      "20.0",
    ]);
    // A uniform slope stays as it is.
    const sloped = await withHeights(xml, async (pts) => pts.map((p) => 100 + 0.04 * metres(p)));
    expect([...sloped.matchAll(/k="ele" v="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "100.0",
      "104.0",
      "108.0",
      "112.0",
      "116.0",
    ]);
  });

  it("gives a node on two streets the mean of their smoothed ground, and fills no-data along a street", async () => {
    const xml =
      '<osm><node id="1" lat="47.4" lon="8.5"/><node id="2" lat="47.4" lon="8.501"/>' +
      '<node id="3" lat="47.401" lon="8.501"/><node id="4" lat="47.4" lon="8.502"/>' +
      '<way id="1"><nd ref="1"/><nd ref="2"/></way><way id="2"><nd ref="2"/><nd ref="3"/></way>' +
      '<way id="3"><nd ref="2"/><nd ref="4"/><nd ref="99"/></way></osm>';
    // Flat at 10 m west of node 2, flat at 30 m north of it; nothing known on the street east of it.
    const out = await withHeights(xml, async (pts) =>
      pts.map(([x, y]) => (y > 47.4 + 1e-9 ? 30 : x < 8.501 - 1e-9 ? 10 : x > 8.501 + 1e-9 ? null : 20)),
    );
    const ele = (id: number) => new RegExp(`<node id="${id}"[^>]*><tag k="ele" v="([^"]+)"`).exec(out)?.[1];
    expect(ele(1)).toBe("10.0");
    expect(ele(3)).toBe("30.0");
    // Node 4 has no height of its own: it takes the street's known ground.
    expect(ele(4)).toBe("20.0");
    expect(Number(ele(2))).toBeGreaterThan(10);
    expect(Number(ele(2))).toBeLessThan(30);
  });

  it("smooths a ground series as the rail profile does", () => {
    const s = Array.from({ length: 41 }, (_, i) => i * 10);
    const v = s.map((_, i) => (i >= 19 && i < 23 ? 45 : 20));
    expect(smoothGround(s, v, 100).every((z) => Math.abs(z - 20) < 1e-9)).toBe(true);
    const slope = s.map((x) => 5 + 0.03 * x);
    expect(smoothGround(s, slope, 100).every((z, i) => Math.abs(z - slope[i]!) < 1e-9)).toBe(true);
    expect(fillGaps([0, 10, 20, 30], [null, 4, null, 8])).toEqual([4, 4, 6, 8]);
    expect(fillGaps([0, 10], [null, null])).toBeNull();
  });

  it("leaves a tile without nodes as it is", async () => {
    const heights = async () => {
      throw new Error("not asked");
    };
    expect(await withHeights("<osm></osm>", heights)).toBe("<osm></osm>");
  });
});
