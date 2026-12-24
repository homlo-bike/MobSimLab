import { z } from "zod";
import { calendarParams } from "./calendar";
import { TILE_ZOOM } from "../street-network/street-network.service";
import { fillGaps, ROAD_PROFILE_STEP_M, ROAD_SMOOTHING_WINDOW_M, smoothGround } from "../terrain/smooth";

/**
 * The road simulation (Phase 5, 07-simulation §3): what the simulator panel sends to start a road run, and the
 * street tiles the worker builds the SUMO network from. The panel builds the scenario from the project's
 * street lines, depots (with the depot layout report) and GIS street setup; the worker matches it to the streets
 * (worker/src/mobsim_worker/jobs/road).
 */

const DAY = 48 * 3600;

/** Settings of a road run. */
export const roadParams = z
  .strictObject({
    from_s: z.number().finite().min(0).max(DAY),
    to_s: z.number().finite().min(0).max(DAY),
    /** Service simulated before the period, so the lines are full when it starts, s. */
    warmup_s: z.number().finite().min(0).max(7200).optional(),
    seed: z.number().int().min(0).max(2_147_483_647).optional(),
    /** SUMO step length, s. */
    step_s: z.number().finite().min(0.1).max(1).optional(),
    /** A second peak in the same run (a run of both peaks: the evening after the morning). */
    second: z
      .strictObject({
        from_s: z.number().finite().min(0).max(DAY),
        to_s: z.number().finite().min(0).max(DAY),
      })
      .refine((p) => p.to_s > p.from_s, "the second peak must end after it starts")
      .refine((p) => p.to_s - p.from_s <= 4 * 3600, "a peak covers at most 4 hours")
      .optional(),
  })
  .refine((p) => p.to_s > p.from_s, "the period must end after it starts")
  .refine((p) => !p.second || p.second.from_s >= p.to_s, "the second peak must start after the first ends")
  .refine((p) => p.to_s - p.from_s <= 12 * 3600, "a road run covers at most 12 hours");
export type RoadSettings = z.infer<typeof roadParams>;

const lonlat = z.tuple([z.number().finite().min(-180).max(180), z.number().finite().min(-85).max(85)]);
const coords = z.array(lonlat).min(2).max(20_000);
const text = (max: number) => z.string().max(max);
const id = z.string().min(1).max(200);

/** One section of the vehicle seen from above (web fleet/vehicleLayout.ts), passed on to the replay as given. */
const vehicleSection = z.strictObject({
  lengthM: z.number().finite().min(0.1).max(60),
  widthM: z.number().finite().min(1).max(4),
  pivotsM: z.array(z.number().finite().min(-2).max(62)).max(8),
  hung: z.boolean(),
  cabFront: z.boolean(),
  cabRear: z.boolean(),
  jointToNext: z.enum(["articulation", "jacobs", "coupler"]).nullable(),
  gapToNextM: z.number().finite().min(0).max(5),
});

const vehicle = z.object({
  length_m: z.number().finite().min(3).max(30),
  width_m: z.number().finite().min(1.5).max(3.5),
  max_speed_kmh: z.number().finite().min(10).max(150),
  weight_t: z.number().finite().min(1).max(60),
  /** Running mass with the average passenger load, t (the energy model's mass); `weight_t` when absent. */
  mass_t: z.number().finite().min(1).max(60).optional(),
  /** `battery` and `trolleybus` run with SUMO's battery model; `other` (diesel and the rest) without. */
  energy: z.enum(["battery", "trolleybus", "other"]),
  battery_kwh: z.number().finite().min(0).max(2000).nullable(),
  hvac_kw: z.number().finite().min(0).max(200),
  /** Starting acceleration, m/s²; absent: SUMO's 1.0 (runs saved before it was sent). */
  accel_ms2: z.number().finite().min(0.1).max(3).optional(),
  /** Service braking, m/s²; absent: 1.5. */
  decel_ms2: z.number().finite().min(0.1).max(5).optional(),
  /** Power at the wheels when speeding up, kW; null or absent: acceleration is not limited by power. */
  wheel_power_kw: z.number().finite().min(1).max(2000).nullable().optional(),
  /** The vehicle's sections, front to back, for the replay to draw it bending at its joints. */
  sections: z.array(vehicleSection).min(1).max(12).optional(),
});

const depotRun = z.object({
  coords,
  time_s: z.number().finite().min(0).max(DAY),
  at: z.number().int().min(0),
});

const line = z
  .object({
    /** The line's index in the project's street lines. */
    index: z.number().int().min(0).max(9999),
    name: text(200),
    mode: z.enum(["bus", "brt", "trolleybus", "intercity_bus"]),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    vehicle,
    dwell_s: z.number().finite().min(0).max(3600),
    /** Per hour from `hour_s`, the dwell at each point of the circuit from the people boarding and alighting. */
    stop_dwells: z
      .array(
        z.object({
          hour_s: z.number().finite().min(0).max(DAY),
          dwell_s: z.array(z.number().finite().min(0).max(3600)).max(1000),
        }),
      )
      .max(48)
      .optional(),
    layover_s: z.number().finite().min(0).max(7200),
    /** The circuit's points from its first end stop; leg k runs from point k to point k + 1 (the last back to 0). */
    points: z
      .array(
        z.object({
          name: text(200),
          kind: z.enum(["via", "stop", "end_stop"]),
          lonlat,
          /** A stop built as a bus bay: the vehicle pulls off the lane there. */
          design: z.literal("bay").optional(),
        }),
      )
      .min(2)
      .max(1000),
    legs: z.array(z.object({ coords, time_s: z.number().finite().min(0).max(DAY) })).max(1000),
    /** Planned departures from the first stop, s after midnight. */
    departures: z.array(z.number().finite().min(0).max(DAY)).max(5000),
    pull_out: depotRun.nullable(),
    pull_in: depotRun.nullable(),
    /** The shared depot the line's vehicles park in. */
    depot: id.nullable(),
    /** Signal priority at the lights on the route: for every vehicle or only late ones, and the lights' actions. */
    signal_priority: z
      .strictObject({
        when: z.enum(["always", "late"]),
        actions: z
          .array(z.enum(["extend", "early", "insert"]))
          .min(1)
          .max(3),
      })
      .optional(),
  })
  .refine((l) => l.legs.length === l.points.length, "every point of a street line needs its leg")
  .refine(
    (l) => (l.stop_dwells ?? []).every((h) => h.dwell_s.length === l.points.length),
    "every point of a street line needs its dwell",
  );

const depot = z.object({
  id,
  name: text(200),
  /** The depot layout's driving network (crates/depot-layout `Report.network`). */
  network: z.object({
    nodes: z.array(z.object({ id, lonlat })).max(50_000),
    edges: z
      .array(
        z.object({
          id,
          kind: z.enum(["gate", "aisle", "lane", "drive"]),
          from: id,
          to: id,
          one_way: z.boolean(),
          coords,
          length_m: z.number().finite().optional(),
          of: id.optional(),
        }),
      )
      .max(50_000),
  }),
  lanes: z
    .array(
      z.object({
        id,
        slots: z
          .array(
            z.object({
              id,
              center: lonlat,
              heading_deg: z.number().finite(),
              length_m: z.number().finite().min(0),
              charger: z.boolean(),
            }),
          )
          .max(1000),
      }),
    )
    .max(5000),
  /** A slot for each vehicle of the lines using the depot (`Capacity.assignments`). */
  assignments: z
    .array(z.object({ line: id, vehicle: z.number().int().min(0), lane: id, slot: id, charger: z.boolean() }))
    .max(20_000),
});

const peak = z.number().int().min(0).max(8000).nullable().optional();

/** One strip of a street laid out section by section (`street_routing::Section`). */
const section = z.object({
  kind: z.enum(["lane", "parking", "island", "green", "protection"]),
  users: z
    .array(z.enum(["car", "bus", "tram", "bike", "taxi", "walk"]))
    .max(6)
    .optional(),
  dir: z.enum(["forward", "backward", "both"]).nullable().optional(),
  width: z.number().min(0).max(50),
  style: z.string().max(20).nullable().optional(),
});

/** What the simulator panel builds from the project for a road run. */
export const roadScenario = z.object({
  driving_side: z.enum(["right", "left"]),
  lines: z.array(line).min(1).max(200),
  depots: z.array(depot).max(100),
  /** The GIS tab's street setup (`StreetSetup`): direction, lanes, bus lanes or a custom layout, and traffic peaks per OSM way. */
  streets: z
    .array(
      z.object({
        way: z.number().int().positive(),
        oneway: z.boolean().nullable().optional(),
        traffic_lanes: z.number().int().min(1).max(12).nullable().optional(),
        bus_lane: z.boolean().nullable().optional(),
        /** A custom layout: replaces the street's lanes, direction and bus lanes. */
        sections: z.array(section).max(60).nullable().optional(),
        cars_morning_peak: peak,
        cars_evening_peak: peak,
      }),
    )
    .max(100_000),
  /**
   * The GIS tab's junction setups, by OSM nodes: traffic lights given (`signals: true`) or taken away, the control
   * (lights, two-way stop, all-way stop, none; unset: as OSM maps it) and a two-way stop's main road (OSM ways).
   */
  junctions: z
    .array(
      z.object({
        nodes: z.array(z.number().int()).min(1).max(50),
        signals: z.boolean().optional(),
        control: z.enum(["signals", "two_way_stop", "all_way_stop", "none"]).optional(),
        main: z.array(z.number().int()).max(50).optional(),
        priority_crossings: z.boolean().optional(),
        pedestrians_per_hour: z.number().int().min(0).max(5000).optional(),
        /** Signal priority here: off, or its own actions and call distance; absent: as the lines set it. */
        signal_priority: z
          .strictObject({
            mode: z.enum(["off", "own"]),
            actions: z
              .array(z.enum(["extend", "early", "insert"]))
              .max(3)
              .optional(),
            detect_m: z.number().min(10).max(500).optional(),
          })
          .optional(),
      }),
    )
    .max(50_000)
    .optional(),
  traffic: z.object({
    /** Cars per hour per direction at peak by road type where the planner set none (`street.peak_cars_*_vph`). */
    defaults: z.object({
      trunk: z.number().min(0).max(8000),
      primary: z.number().min(0).max(8000),
      secondary: z.number().min(0).max(8000),
      tertiary: z.number().min(0).max(8000),
      local: z.number().min(0).max(8000),
    }),
    /** Off-peak traffic as a share of the peak value (`street.off_peak_traffic_share`). */
    off_peak_share: z.number().min(0).max(1),
    /** The morning and evening peak windows, s after midnight. */
    peaks: z.array(z.tuple([z.number().min(0).max(DAY), z.number().min(0).max(DAY)])).max(4),
    /**
     * Background traffic from a car matrix instead of the streets' peak values (#286): a finished demand run's
     * car trips (the worker reads its `od.omx`), or a matrix the planner uploaded, in cars an hour between zones.
     */
    matrix: z
      .union([
        z.strictObject({ demand_run_id: z.uuid() }),
        z.strictObject({
          zones: z
            .array(z.strictObject({ id: z.string().min(1).max(64), lonlat }))
            .min(2)
            .max(3000),
          trips: z
            .array(
              z.tuple([
                z.number().int().min(0),
                z.number().int().min(0),
                z.number().finite().min(0).max(20_000),
              ]),
            )
            .max(500_000),
        }),
      ])
      .optional(),
    /** Traffic counts the matrix's cars are fitted to: cars in a time window on a street or into a junction. */
    counts: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(64),
          name: text(200).optional(),
          kind: z.enum(["street", "junction"]),
          way: z.number().int().optional(),
          nodes: z.array(z.number().int()).max(50).optional(),
          lonlat,
          /** Direction the counted cars drive, degrees from north; absent or null: both directions. */
          towards_deg: z.number().finite().min(0).max(360).nullable().optional(),
          from_s: z.number().finite().min(0).max(DAY),
          to_s: z.number().finite().min(0).max(DAY),
          cars: z.number().finite().min(0).max(100_000),
        }),
      )
      .max(5000)
      .optional(),
    /** How far round a zone's centre its cars start and end, m (`road.matrix_connector_m`). */
    connector_m: z.number().finite().min(50).max(5000).optional(),
    /** How often a background car looks for a faster route while it drives, s (`road.reroute_period_s`). */
    reroute_period_s: z.number().finite().min(0).max(3600).optional(),
    /** GEH under which a count counts as met (`road.count_geh_ok`). */
    geh_ok: z.number().finite().min(1).max(20).optional(),
  }),
  /** Charging power of a trolleybus under its wires, kW (`street.trolley_wire_charge_kw`). */
  trolley_charge_kw: z.number().min(0).max(1000),
  /** People per hour across a priority crossing junction without its own number (`road.crossing_pedestrians_per_hour`). */
  crossing_pedestrians_per_hour: z.number().min(0).max(5000).optional(),
  /**
   * SUMO's emission class of the background cars (`street.car_emission_class`, with the model's prefix), for
   * the cars' fuel use and exhaust per street. Absent: the worker's default.
   */
  car_emission_class: z
    .string()
    .regex(/^HBEFA4\/PC_[A-Za-z0-9_-]{1,40}$/)
    .optional(),
  /**
   * Present when the run also counts conflicts between vehicles (`road.conflict_*`): the limits of time to
   * collision (s), deceleration to avoid a crash (m/s²) and post-encroachment time (s).
   */
  conflicts: z
    .strictObject({
      ttc_s: z.number().min(0.1).max(10),
      drac_mps2: z.number().min(0.5).max(10),
      pet_s: z.number().min(0.1).max(10),
    })
    .optional(),
  /** The junction report's HCM values (`road.junction_*`); absent: the worker's defaults. */
  junction_report: z
    .strictObject({
      saturation_pcphpl: z.number().min(500).max(3000),
      left_factor: z.number().min(0.1).max(1),
      right_factor: z.number().min(0.1).max(1),
      lost_s: z.number().min(0).max(15),
      bus_pce: z.number().min(1).max(5),
      allway_headway_s: z.number().min(1).max(10),
    })
    .optional(),
  /** Signal priority values (`road.tsp_*`), s and m; absent: the worker's defaults. */
  signal_priority: z
    .strictObject({
      detect_m: z.number().min(10).max(500),
      max_extension_s: z.number().min(0).max(60),
      min_green_s: z.number().min(0).max(60),
      insert_green_s: z.number().min(1).max(60),
      yellow_s: z.number().min(0).max(10),
      late_s: z.number().min(0).max(1800),
    })
    .optional(),
  /**
   * The GIS tab's signal corridors used in this run, with their plans (#282): per junction its OSM nodes, the
   * corridor street's OSM ways, its two greens and its offset in the common cycle, s.
   */
  signal_plan: z
    .strictObject({
      corridors: z
        .array(
          z.strictObject({
            name: text(200),
            cycle_s: z.number().min(10).max(300),
            weight_a: z.number().min(0).max(1),
            junctions: z
              .array(
                z.strictObject({
                  nodes: z.array(z.number().int()).min(1).max(50),
                  name: text(300).optional(),
                  main: z.array(z.number().int()).max(12),
                  main_green_s: z.number().min(0).max(300),
                  cross_green_s: z.number().min(0).max(300),
                  offset_s: z.number().min(0).max(300),
                }),
              )
              .min(2)
              .max(40),
          }),
        )
        .max(50),
    })
    .optional(),
  /**
   * Places where the planned railway crosses a street (the railway tool's level crossings): the street's OSM
   * way, the crossing point and when its trains close the street, s after midnight.
   */
  level_crossings: z
    .array(
      z.strictObject({
        id,
        way: z.number().int(),
        street: text(300),
        lonlat,
        protection: z.enum(["barriers", "traffic_signals"]),
        closures: z
          .array(z.tuple([z.number().finite().min(0).max(DAY), z.number().finite().min(0).max(DAY)]))
          .max(5000),
      }),
    )
    .max(500)
    .optional(),
  /**
   * The railway, when its trams run along the run's streets (the topology's `street_running`): the worker's rail
   * kernel runs its day and hands the trams to the road run on those streets (ADR-0007). The texts are checked
   * by the kernel; here only their size.
   */
  trams: z
    .union([
      z.strictObject({
        topology: z
          .string()
          .min(2)
          .max(8 * 1024 * 1024),
        lines: z
          .string()
          .min(2)
          .max(8 * 1024 * 1024),
        // The rail run's settings, bounded as every rail run's are.
        params: calendarParams,
      }),
      // In a simulation of the Sim Lab: the simulation's own railway (its network, its lines with the
      // Ridership step's dwells, its settings), so it is not sent twice and its trams keep its timetable.
      z.strictObject({ from_rail: z.literal(true) }),
    ])
    .optional(),
  /** A run of both peaks: the second peak's lines, with their departures and dwells in that peak. */
  second: z.object({ lines: z.array(line).max(200) }).optional(),
});
export type RoadScenario = z.infer<typeof roadScenario>;

/** Room around the lines and depots taken into the network, m (worker `MARGIN_M`). */
export const ROAD_MARGIN_M = 600;

/**
 * Most street tiles one road run may take: the tiles along a whole city's bus lines, airport line included. The
 * tiles are loaded in the background and stored compressed, as for a demand run (`MAX_DEMAND_TILES`), and the
 * network column's size limit still guards a very dense area.
 */
export const MAX_ROAD_TILES = 320;

/** Longest step between the points checked along a route, m; well under a tile's width. */
const ROAD_STEP_M = 200;

/** Purpose: the web-mercator tile at zoom 14 holding a point. */
export function tileOf(lon: number, lat: number): [number, number] {
  const n = 2 ** TILE_ZOOM;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/**
 * Purpose: the street tiles a road run needs: every tile within `ROAD_MARGIN_M` of the lines' routes, their
 * depot runs and the depots. Only the tiles along the routes are taken, not the whole box around them, so a
 * city's lines that fan out to its suburbs and airport do not take every tile of the empty land between them.
 * Output: tiles `[x, y]`, north to south, west to east.
 */
export function roadTiles(s: RoadScenario): [number, number][] {
  const paths: [number, number][][] = [];
  for (const l of [...s.lines, ...(s.second?.lines ?? [])]) {
    for (const leg of l.legs) paths.push(leg.coords);
    if (l.pull_out) paths.push(l.pull_out.coords);
    if (l.pull_in) paths.push(l.pull_in.coords);
  }
  for (const d of s.depots) for (const n of d.network.nodes) paths.push([n.lonlat]);
  const seen = new Map<string, [number, number]>();
  const around = (lon: number, lat: number) => {
    const dLat = ROAD_MARGIN_M / 111_320;
    const dLon = ROAD_MARGIN_M / (111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
    const [x0, y0] = tileOf(lon - dLon, lat + dLat);
    const [x1, y1] = tileOf(lon + dLon, lat - dLat);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) seen.set(`${x}/${y}`, [x, y]);
  };
  for (const path of paths) {
    path.forEach(([lon, lat], i) => {
      around(lon, lat);
      const next = path[i + 1];
      if (!next) return;
      // Points between two far-apart coordinates, so a long straight piece does not skip a tile.
      const kx = 111_320 * Math.max(0.1, Math.cos((lat * Math.PI) / 180));
      const m = Math.hypot((next[0] - lon) * kx, (next[1] - lat) * 111_320);
      const n = Math.ceil(m / ROAD_STEP_M);
      for (let k = 1; k < n; k++) around(lon + ((next[0] - lon) * k) / n, lat + ((next[1] - lat) * k) / n);
    });
  }
  return [...seen.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/**
 * Purpose: an OSM XML street tile with a ground height (`ele`, m) on every node the terrain has one for, so the
 * road run's streets have their slopes (the worker passes `--osm.elevation` to netconvert). The ground is sampled
 * along each way every `ROAD_PROFILE_STEP_M` and smoothed over `ROAD_SMOOTHING_WINDOW_M` as the rail profile is
 * (`smoothGround`): GLO-30 measures the top of buildings and trees, so a street beside a tall building took a
 * false climb. A node on several ways takes the mean of their smoothed ground; a node on no way of two nodes or
 * more keeps its own height.
 * Inputs: the tile; a function giving the heights of points in order (null where there is no data).
 * Output: the tile with the heights added; the tile as it was when it has no nodes.
 */
export async function withHeights(
  xml: string,
  heightsOf: (points: [number, number][]) => Promise<Array<number | null>>,
  windowM = ROAD_SMOOTHING_WINDOW_M,
): Promise<string> {
  const NODE = /<node\b([^>]*?)(\/?)>/g;
  const attr = (attrs: string, name: string) => {
    const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
    return m ? Number(m[1]) : NaN;
  };
  const points: [number, number][] = [];
  const ids: number[] = [];
  for (const m of xml.matchAll(NODE)) {
    points.push([attr(m[1]!, "lon"), attr(m[1]!, "lat")]);
    ids.push(attr(m[1]!, "id"));
  }
  if (!points.length) return xml;
  const ok = points.map(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
  const index = new Map<number, number>();
  ids.forEach((id, i) => {
    if (ok[i] && Number.isFinite(id)) index.set(id, i);
  });
  // Each way's runs of nodes the tile holds, with their distances along the way and the points between them.
  const chains = streetChains(xml, index, points);
  const asked = points.filter((_, i) => ok[i]);
  for (const c of chains) asked.push(...c.extra);
  const got = asked.length ? await heightsOf(asked) : [];
  const heights: Array<number | null> = [];
  let k = 0;
  for (let i = 0; i < points.length; i++) heights.push(ok[i] ? (got[k++] ?? null) : null);
  // The smoothed ground at each node, summed over the ways it lies on.
  const sum = new Float64Array(points.length);
  const count = new Uint16Array(points.length);
  for (const c of chains) {
    const raw = c.at.map((a) => (a.node !== undefined ? heights[a.node]! : (got[k++] ?? null)));
    const filled = fillGaps(
      c.at.map((a) => a.s),
      raw,
    );
    if (!filled) continue;
    const smooth = smoothGround(
      c.at.map((a) => a.s),
      filled,
      windowM,
    );
    c.at.forEach((a, j) => {
      if (a.node === undefined || !Number.isFinite(smooth[j]!)) return;
      sum[a.node] = sum[a.node]! + smooth[j]!;
      count[a.node] = count[a.node]! + 1;
    });
  }
  let i = 0;
  return xml.replace(NODE, (whole, attrs: string, closed: string) => {
    const n = i++;
    const h = count[n] ? sum[n]! / count[n]! : heights[n];
    if (h === null || h === undefined || !Number.isFinite(h)) return whole;
    const tag = `<tag k="ele" v="${h.toFixed(1)}"/>`;
    return closed ? `<node${attrs}>${tag}</node>` : `<node${attrs}>${tag}`;
  });
}

/** A run of a way's nodes the tile holds: the positions along it, nodes (by index) and points between them. */
interface StreetChain {
  at: Array<{ s: number; node?: number }>;
  /** The points between the nodes, in the order of `at`. */
  extra: [number, number][];
}

/**
 * Purpose: each way's runs of two nodes or more that the tile holds (a node it lacks ends a run), sampled every
 * `ROAD_PROFILE_STEP_M` between the nodes. Inputs: the tile, node index by id, the nodes' points.
 */
function streetChains(xml: string, index: Map<number, number>, points: [number, number][]): StreetChain[] {
  const out: StreetChain[] = [];
  for (const w of xml.matchAll(/<way\b[^>]*>([\s\S]*?)<\/way>/g)) {
    const refs = [...w[1]!.matchAll(/<nd\b[^>]*?\bref="(-?\d+)"/g)].map((m) => index.get(Number(m[1])));
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 2) out.push(chainOf(run, points));
      run = [];
    };
    for (const r of refs) {
      if (r === undefined) flush();
      else run.push(r);
    }
    flush();
  }
  return out;
}

/** Purpose: the positions along a run of nodes, with points every `ROAD_PROFILE_STEP_M` between them. */
function chainOf(nodes: number[], points: [number, number][]): StreetChain {
  const at: StreetChain["at"] = [{ s: 0, node: nodes[0]! }];
  const extra: [number, number][] = [];
  let s = 0;
  for (let j = 1; j < nodes.length; j++) {
    const [ax, ay] = points[nodes[j - 1]!]!;
    const [bx, by] = points[nodes[j]!]!;
    const kx = 111_320 * Math.cos((((ay + by) / 2) * Math.PI) / 180);
    const len = Math.hypot((bx - ax) * kx, (by - ay) * 111_320);
    const n = Math.ceil(len / ROAD_PROFILE_STEP_M);
    for (let q = 1; q < n; q++) {
      at.push({ s: s + (len * q) / n });
      extra.push([ax + ((bx - ax) * q) / n, ay + ((by - ay) * q) / n]);
    }
    s += len;
    at.push({ s, node: nodes[j]! });
  }
  return { at, extra };
}
