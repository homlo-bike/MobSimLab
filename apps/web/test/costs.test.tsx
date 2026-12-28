import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { landValueAt } from "../src/features/costs/land";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CostTables, fmtMoney } from "../src/features/costs/CostTables";
import { currencyOf } from "../src/features/costs/currencies";
import { type CountryEconomy, type EconomyApi, pricesFrom } from "../src/features/costs/economy";
import { estimate, perLine, structureOf, sum } from "../src/features/costs/model";
import { libraryValue, outsideLibraryRange, paramValue } from "../src/features/costs/params";
import type { LineReport, Network, RailEngine, RailView, TrackView } from "../src/features/railways/types";
import { lineInput, type SavedStreetLine, type StreetLinesDoc } from "../src/features/street-lines/saved";
import { fleetRow, streetBlocks } from "../src/features/timetables/blocks";
import type { LineView } from "../src/features/street-lines/types";

afterEach(cleanup);

const METRO_TRAIN = "alstom_metropolis-amsterdam-m5-6-car"; // 116.2 m

/** A metro line: 0.5 km at street level, a 0.2 km ramp, then 1.3 km on the second underground level. */
function railway(extra: Partial<Network["tracks"][number]> = {}): Network {
  return {
    origin: [4.9, 52.37],
    mode: "metro",
    stations: [
      {
        id: 1,
        name: "West",
        x: 0,
        y: 0,
        rotation_deg: 0,
        level: "street",
        side_platforms: 2,
        island_platforms: 0,
        platform_length_m: 120,
      },
      {
        id: 2,
        name: "East",
        x: 2000,
        y: 0,
        rotation_deg: 0,
        level: "underground2",
        side_platforms: 0,
        island_platforms: 1,
        platform_length_m: 120,
      },
    ],
    tracks: [
      {
        id: 10,
        name: "Main",
        start: { type: "station", station: 1, end: 1, tracks: [0, 1] },
        end: { type: "station", station: 2, end: 0, tracks: [0, 1] },
        points: [],
        tracks: 2,
        level: "street",
        power: "auto",
        use: "running",
        bed: "auto",
        lead_start_m: 30,
        lead_end_m: 30,
        ...extra,
      },
    ],
    switches: [],
    lines: [
      {
        id: "M1",
        name: "M1",
        color: "#0055aa",
        stations: [1, 2],
        vehicle: METRO_TRAIN,
        units: 1,
        first_min: 300,
        last_min: 1440,
        peak_headway_min: 5,
        offpeak_headway_min: 10,
      },
    ],
  };
}

function railView(): RailView {
  const track = {
    id: 10,
    length_m: 2000,
    tracks: 2,
    mode: "metro",
    levels: [
      { from_m: 0, to_m: 500, level: "street" },
      { from_m: 500, to_m: 700, level: "ramp" },
      { from_m: 700, to_m: 2000, level: "underground2" },
    ],
    centre: [],
  } as unknown as TrackView;
  return {
    tracks: [track],
    stations: [
      { id: 1, lonlat: [4.9, 52.37], mode: "metro" },
      { id: 2, lonlat: [4.929, 52.37], mode: "metro" },
    ],
    switches: [{ id: 1, track: 10 }],
  } as unknown as RailView;
}

const REPORT: LineReport = {
  id: "M1",
  trips: 200,
  outbound_s: 240,
  return_s: 240,
  trains: 4,
  issues: [],
  stations: [],
  shifted: [],
  unplaced: [],
};

function streetView(): LineView {
  const points = (["end_stop", "stop", "end_stop"] as const).map((kind, seq) => ({
    id: seq + 1,
    seq,
    kind,
    name: `P${seq + 1}`,
    lonlat: [7 + seq * 0.01, 50] as [number, number],
    status: "ok" as const,
    message: null,
    bearing_deg: 90,
    bay: null,
  }));
  return {
    points,
    legs: [{ index: 0 }, { index: 1 }],
    length_m: 6000,
    time_s: 1500,
    bus_lane_m: 2000,
  } as unknown as LineView;
}

const STREET: StreetLinesDoc = {
  lines: [
    {
      name: "Route 7",
      profile: {
        mode: "trolleybus",
        height_m: 3.4,
        weight_t: 19,
        length_m: 12,
        max_speed_kmh: 70,
        battery_range_m: 0,
        doors_both_sides: false,
      },
      timing: { headwayMin: 10, dwellS: 20, layoverMin: 5 },
      points: [],
      depot: null,
      depotStops: {},
      view: streetView(),
    },
  ],
} as unknown as StreetLinesDoc;

const ECON: CountryEconomy = {
  country: { iso3: "NLD", iso2: "NL", name: "Netherlands" },
  ppp: { year: 2024, value: 0.8 },
  fx: { year: 2024, value: 0.92 },
  usDeflator: { base: { year: 2023, value: 100 }, latest: { year: 2025, value: 110 } },
  source: { name: "World Bank", note: "", licence: "CC BY 4.0", url: "https://data.worldbank.org/" },
};

const UNIT = {
  currency: "USD",
  ppp: 1,
  fx: 1,
  escalation: 1,
  year: null,
  own: { ppp: false, fx: false, escalation: false },
};

describe("cost parameters and prices", () => {
  it("uses the mode's library value and a project's own medium value, with low and high moving along", () => {
    expect(libraryValue("cost.civil.tbm_per_km", "metro")).toEqual(
      libraryValue("cost.civil.tbm_per_km", "*"),
    );
    const lib = libraryValue("cost.civil.at_grade_per_km", "tram");
    expect(paramValue("cost.civil.at_grade_per_km", "tram", {})).toEqual(lib);
    const own = paramValue("cost.civil.at_grade_per_km", "tram", {
      "cost.civil.at_grade_per_km.tram": lib[1] * 2,
    });
    expect(own).toEqual([lib[0] * 2, lib[1] * 2, lib[2] * 2]);
    // One value for every mode applies where the mode has none of its own.
    expect(paramValue("cost.civil.tbm_per_km", "metro", { "cost.civil.tbm_per_km": 99 })[1]).toBe(99);
  });

  it("converts with the World Bank's values unless the project sets its own", () => {
    const p = pricesFrom(ECON, {});
    expect(p).toMatchObject({ currency: "EUR", ppp: 0.8, fx: 0.92, year: 2025 });
    expect(p.escalation).toBeCloseTo(1.1);
    const q = pricesFrom(ECON, { "cost.country.ppp": 0.75, "cost.country.escalation": 1.2 });
    expect(q).toMatchObject({
      ppp: 0.75,
      fx: 0.92,
      escalation: 1.2,
      own: { ppp: true, fx: false, escalation: true },
    });
    expect(pricesFrom(null, {})).toMatchObject({ currency: "USD", ppp: 1, fx: 1, escalation: 1 });
    expect(currencyOf("deu")).toBe("EUR");
    expect(currencyOf("KEN")).toBe("KES");
    expect(fmtMoney(1.25e9, "EUR")).toBe("€1.3B");
    expect(fmtMoney(5e6, null)).toBe("5M LCU");
  });
});

describe("construction type of a stretch", () => {
  it("follows the railway editor's choice, else the level and mode", () => {
    expect(structureOf("underground", {}, "metro")).toBe("cut_and_cover");
    expect(structureOf("underground2", {}, "metro")).toBe("tbm");
    expect(structureOf("underground", { tunnel: "tbm" }, "metro")).toBe("tbm");
    expect(structureOf("cutting", { tunnel: "tbm" }, "tram")).toBe("cutting");
    expect(structureOf("underground2", { tunnel: "cut_and_cover" }, "tram")).toBe("cut_and_cover");
    expect(structureOf("elevated", {}, "tram")).toBe("elevated");
    expect(structureOf("elevated2", {}, "high_speed_rail")).toBe("viaduct");
    expect(structureOf("elevated", { structure: "bridge" }, "metro")).toBe("bridge");
    expect(structureOf("street", { structure: "bridge" }, "metro")).toBe("at_grade");
    expect(structureOf("ramp", {}, "metro")).toBe("ramp");
  });
});

describe("estimate", () => {
  const rail = () =>
    estimate({
      railway: railway(),
      view: railView(),
      reports: { M1: REPORT },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });

  it("costs each stretch by its construction type, the systems, switches and stations", () => {
    const e = rail();
    const amount = (cat: string) => sum(e.items.filter((x) => x.category === cat).map((x) => x.amount));
    const v = (key: string) => libraryValue(key, "metro");
    expect(amount("at_grade")[1]).toBeCloseTo(0.5 * v("cost.civil.at_grade_per_km")[1] * 1e6);
    expect(amount("ramp")[1]).toBeCloseTo(0.2 * v("cost.civil.ramp_per_km")[1] * 1e6);
    expect(amount("tbm")[1]).toBeCloseTo(1.3 * v("cost.civil.tbm_per_km")[1] * 1e6);
    expect(amount("cut_and_cover")[1]).toBe(0);
    expect(amount("systems")[1]).toBeCloseTo(2 * v("cost.systems_per_km")[1] * 1e6);
    expect(amount("switches")[1]).toBeCloseTo(v("cost.switch_each")[1] * 1e6);
    expect(amount("stations")[1]).toBeCloseTo(
      (v("cost.station.at_grade")[1] + v("cost.station.underground_deep")[1]) * 1e6,
    );
    for (const x of e.items) expect(x.amount[0]).toBeLessThanOrEqual(x.amount[2]);
  });

  it("takes the railway editor's tunnel method", () => {
    const e = estimate({
      railway: railway({ tunnel: "cut_and_cover" }),
      view: railView(),
      reports: { M1: REPORT },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    expect(e.items.some((x) => x.category === "cut_and_cover")).toBe(true);
    expect(e.items.some((x) => x.category === "tbm")).toBe(false);
  });

  it("costs a track and a station that re-use existing structures as refurbished", () => {
    const net = railway({ existing: true });
    net.stations[1] = { ...net.stations[1]!, existing: true };
    const e = estimate({
      railway: net,
      view: railView(),
      reports: { M1: REPORT },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    const v = (key: string) => libraryValue(key, "metro");
    const amount = (cat: string) => sum(e.items.filter((x) => x.category === cat).map((x) => x.amount));
    // The tunnel and the ramp are refurbished; the stretch at street level is new.
    expect(amount("tbm")[1]).toBeCloseTo(1.3 * v("cost.civil.refurbish_structure_per_km")[1] * 1e6);
    expect(amount("ramp")[1]).toBeCloseTo(0.2 * v("cost.civil.refurbish_structure_per_km")[1] * 1e6);
    expect(amount("at_grade")[1]).toBeCloseTo(0.5 * v("cost.civil.at_grade_per_km")[1] * 1e6);
    expect(amount("stations")[1]).toBeCloseTo(
      (v("cost.station.at_grade")[1] + v("cost.station.refurbish")[1]) * 1e6,
    );
    expect(e.items.find((x) => x.param === "cost.station.refurbish")!.label).toBe(
      "Stations underground, deep, refurbished",
    );
    expect(v("cost.civil.refurbish_structure_per_km")[1]).toBeLessThan(
      v("cost.civil.cut_and_cover_per_km")[1],
    );
  });

  it("costs an existing railway kept, renewed or upgraded", () => {
    const run = (how?: "keep" | "renew" | "upgrade") =>
      estimate({
        railway: railway(how ? { existing_track: how } : {}),
        view: railView(),
        reports: { M1: REPORT },
        streetLines: [],
        prefs: {},
        prices: UNIT,
      });
    const v = (key: string) => libraryValue(key, "metro")[1] * 1e6;
    const amount = (e: ReturnType<typeof run>, cat: string) =>
      sum(e.items.filter((x) => x.category === cat).map((x) => x.amount))[1];
    const kept = run("keep");
    // Kept as it is: no civil works, track, systems or switches; a note says how much was kept.
    for (const cat of ["at_grade", "ramp", "tbm", "systems", "switches"]) expect(amount(kept, cat)).toBe(0);
    expect(kept.notes.some((n) => n.includes("kept as it is") && n.includes("2 km"))).toBe(true);
    // Renewed: new track over the whole 2 km (with the systems, as track is), structures refurbished, nothing
    // at grade, and the switch renewed.
    const renewed = run("renew");
    expect(amount(renewed, "systems")).toBeCloseTo(2 * v("cost.track_renewal_per_km"));
    expect(renewed.items.find((x) => x.param === "cost.track_renewal_per_km")!.label).toMatch(/, renewed$/);
    expect(amount(renewed, "tbm")).toBeCloseTo(1.3 * v("cost.civil.refurbish_structure_per_km"));
    expect(amount(renewed, "ramp")).toBeCloseTo(0.2 * v("cost.civil.refurbish_structure_per_km"));
    expect(amount(renewed, "at_grade")).toBe(0);
    expect(amount(renewed, "switches")).toBeCloseTo(amount(run(), "switches"));
    // Upgraded: the formation at grade upgraded, new systems, structures refurbished.
    const upgraded = run("upgrade");
    expect(amount(upgraded, "at_grade")).toBeCloseTo(0.5 * v("cost.civil.track_upgrade_per_km"));
    expect(amount(upgraded, "systems")).toBeCloseTo(2 * v("cost.systems_per_km"));
    expect(amount(upgraded, "tbm")).toBeCloseTo(1.3 * v("cost.civil.refurbish_structure_per_km"));
    // New construction costs most, then upgrade, then renewal, then keeping.
    const total = (e: ReturnType<typeof run>) =>
      sum(e.items.filter((x) => x.category !== "vehicles").map((x) => x.amount))[1];
    expect(total(run())).toBeGreaterThan(total(upgraded));
    expect(total(upgraded)).toBeGreaterThan(total(renewed));
    expect(total(renewed)).toBeGreaterThan(total(kept));
  });

  it("buys the land along a marked track and under its stations above ground (#333)", () => {
    const view = railView();
    view.tracks[0]!.centre = [
      [4.9, 52.37],
      [4.92, 52.37],
    ];
    view.stations[0] = { ...view.stations[0]!, name: "West", box_length_m: 120, box_width_m: 20 } as never;
    view.stations[1] = { ...view.stations[1]!, name: "East", box_length_m: 120, box_width_m: 20 } as never;
    const run = (land: boolean, valueAt?: () => [number, number, number] | null) =>
      estimate({
        railway: railway(land ? { land: true } : {}),
        view,
        reports: { M1: REPORT },
        streetLines: [],
        prefs: {},
        prices: UNIT,
        landValueAt: valueAt,
      });
    const value = () => [800, 1000, 1500] as [number, number, number];
    const e = run(true, value);
    const land = e.items.filter((x) => x.category === "land");
    // 0.5 km at street level and 0.2 km of ramp, not the 1.3 km in tunnel: 700 m × 15 m.
    const track = land.find((x) => x.label.startsWith("Land along Main"))!;
    expect(track.quantity).toBeCloseTo(10_500);
    // The land value plus 15 % for buildings and other compensation (Kim et al. 2020).
    expect(track.amount[1]).toBeCloseTo(10_500 * 1000 * 1.15);
    expect(track.amount[0]).toBeCloseTo(12 * 700 * 800 * 1.1);
    expect(track.amount[2]).toBeCloseTo(20 * 700 * 1500 * 1.2);
    // The station at street level is bought, the deep one is not.
    const stations = land.filter((x) => x.label.startsWith("Land under station"));
    expect(stations.map((x) => x.label)).toEqual(["Land under station West"]);
    expect(stations[0]!.amount[1]).toBeCloseTo(2400 * 1000 * 1.15);
    // Land gets no design, contingency or upkeep share, and nothing changes without a marked track.
    const plain = run(false, value);
    const cat = (x: typeof e, c: string) =>
      sum(x.items.filter((i) => i.category === c).map((i) => i.amount))[1];
    expect(cat(e, "engineering")).toBeCloseTo(cat(plain, "engineering"));
    expect(cat(e, "contingency")).toBeCloseTo(cat(plain, "contingency"));
    expect(plain.items.some((x) => x.category === "land")).toBe(false);
    // Without a value of land, the land is left out and a note says so.
    const unknown = run(true, () => null);
    expect(unknown.items.some((x) => x.category === "land")).toBe(false);
    expect(unknown.notes.at(-1)).toMatch(/^Land to buy is left out for 2 marked tracks or stations/);
  });

  it("values land from the region's land value, else GDP per person × the benefit tables' ratio (#333)", () => {
    const ring: [number, number][] = [
      [4.8, 52.3],
      [5.0, 52.3],
      [5.0, 52.4],
      [4.8, 52.4],
      [4.8, 52.3],
    ];
    const region = (values: Record<string, number>) =>
      [{ id: "r", name: "R", ring, source: "drawn", values }] as never;
    expect(landValueAt(region({ landValuePerM2: 3000 }), 20_000, undefined)([4.9, 52.37])).toEqual([
      3000, 3000, 3000,
    ]);
    // The library's 0.03, 0.07 and 0.15 of GDP per person.
    const fallback = landValueAt(region({}), 20_000, undefined)([4.9, 52.37])!;
    expect(fallback[0]).toBeCloseTo(600);
    expect(fallback[1]).toBeCloseTo(1400);
    expect(fallback[2]).toBeCloseTo(3000);
    expect(landValueAt([], null, undefined)([4.9, 52.37])).toBeNull();
  });

  it("measures a rail line along the track when the timetable planner has run it", () => {
    // The track bends: 2.6 km along it, though the terminals are closer in a straight line.
    const stations = [
      { station_id: "group:a", name: "A", km: 0 },
      { station_id: "group:b", name: "B", km: 2.6 },
    ];
    const e = estimate({
      railway: railway(),
      view: railView(),
      reports: { M1: { ...REPORT, stations } },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    const line = e.lines.find((l) => l.id === "rail:M1")!;
    expect(line.lengthKm).toBeCloseTo(2.6);
    expect(line.lengthKm).toBeGreaterThan(rail().lines.find((l) => l.id === "rail:M1")!.lengthKm);
    const days = libraryValue("cost.days_per_year", "*")[1];
    expect(line.kmPerYear).toBeCloseTo(200 * 2.6 * days);
  });

  it("counts a rail line's short trips as short: the report's own time and distance of its trips", () => {
    const e = estimate({
      railway: railway(),
      view: railView(),
      reports: { M1: { ...REPORT, service_s: 150 * 3600, train_km: 400 } },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    const line = e.lines.find((l) => l.id === "rail:M1")!;
    const days = libraryValue("cost.days_per_year", "*")[1];
    expect(line.kmPerYear).toBeCloseTo(400 * days);
    expect(line.hoursPerWeekday).toBeCloseTo(150);
    expect(line.hoursPerYear).toBeCloseTo(150 * days);
  });

  it("measures a rail line without trips along the track too, not between its terminals (B078)", () => {
    const e = estimate({
      railway: railway(),
      view: railView(),
      reports: { M1: { ...REPORT, trips: 0, trains: 0, stations: [], length_km: 2.6 } },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    const line = e.lines.find((l) => l.id === "rail:M1")!;
    expect(line.lengthKm).toBeCloseTo(2.6);
    // A report from before the planner measured it: the straight line between the stations, as before.
    const old = estimate({
      railway: railway(),
      view: railView(),
      reports: { M1: { ...REPORT, trips: 0, trains: 0, stations: [] } },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    expect(old.lines.find((l) => l.id === "rail:M1")!.lengthKm).toBeLessThan(2.6);
  });

  it("sizes the fleet, depot and service of a rail line", () => {
    const e = rail();
    const line = e.lines.find((l) => l.id === "rail:M1")!;
    expect(line.inService).toBe(4);
    expect(line.lengthKm).toBeGreaterThan(1.9);
    const days = libraryValue("cost.days_per_year", "*")[1];
    expect(line.hoursPerYear).toBeCloseTo(((200 * 240) / 3600) * days);
    const veh = e.items.find((x) => x.category === "vehicles")!;
    const spare = libraryValue("mode.spare_share", "metro")[1];
    expect(veh.quantity).toBe(Math.ceil(4 * (1 + spare)));
    expect(veh.rate[1]).toBeCloseTo(libraryValue("cost.vehicle_per_train_m", "metro")[1] * 1e6 * 116.2);
    const carKm = e.items.find((x) => x.param === "cost.opex.car_km")!;
    const carM = libraryValue("cost.opex.car_length_m", "metro")[1];
    expect(carKm.quantity).toBeCloseTo(line.kmPerYear * (116.2 / carM));
    const shorter = estimate({
      railway: railway(),
      view: railView(),
      reports: { M1: REPORT },
      streetLines: [],
      prefs: { "cost.opex.car_length_m": 20 },
      prices: UNIT,
    }).items.find((x) => x.param === "cost.opex.car_km")!;
    expect(shorter.quantity).toBeCloseTo(line.kmPerYear * (116.2 / 20));
    expect(e.items.some((x) => x.category === "engineering")).toBe(true);
    expect(e.items.some((x) => x.category === "overheads")).toBe(true);
  });

  it("buys a train shared with other lines once, with its own line, and rounds 20 × 1.15 to 23 (DAM-N3)", () => {
    const vehicles = (r: LineReport, prefs: Record<string, number> = {}) =>
      estimate({
        railway: railway(),
        view: railView(),
        reports: { M1: r },
        streetLines: [],
        prefs,
        prices: UNIT,
      }).items.find((x) => x.category === "vehicles")!;
    // 6 trains run M1's trips; 4 of them are M1's own, the other 2 belong to lines they run longer.
    const shared = vehicles({ ...REPORT, trains: 6, fleet_trains: 4 });
    const spare = libraryValue("mode.spare_share", "metro")[1];
    expect(shared.quantity).toBe(Math.ceil(4 * (1 + spare) - 1e-9));
    // 20 × (1 + 0.15) is 23.000000000000004 in floating point: still 23 trains, as in the Vehicle blocks table.
    expect(vehicles({ ...REPORT, trains: 20 }, { "mode.spare_share.metro": 0.15 }).quantity).toBe(23);
  });

  it("still charges the car-km of a line whose trains all belong to other lines", () => {
    const items = (r: LineReport) =>
      estimate({
        railway: railway(),
        view: railView(),
        reports: { M1: r },
        streetLines: [],
        prefs: {},
        prices: UNIT,
      }).items;
    const carKm = (r: LineReport) => items(r).find((x) => x.param === "cost.opex.car_km")?.quantity;
    // The Damascus trams shared by T1, T2 and T3 belong to T1: T2 owns none, but its trips still run its train-km.
    const owned = carKm(REPORT);
    expect(owned).toBeGreaterThan(0);
    expect(carKm({ ...REPORT, fleet_trains: 0 })).toBeCloseTo(owned!);
    expect(items({ ...REPORT, fleet_trains: 0 }).some((x) => x.category === "vehicles")).toBe(false);
  });

  it("converts to the country's currency: PPP for construction, the exchange rate for vehicles", () => {
    const base = rail();
    const local = estimate({
      railway: railway(),
      view: railView(),
      reports: { M1: REPORT },
      streetLines: [],
      prefs: {},
      prices: pricesFrom(ECON, {}),
    });
    const tbm = (e: typeof base) => e.items.find((x) => x.category === "tbm")!.amount[1];
    const veh = (e: typeof base) => e.items.find((x) => x.category === "vehicles")!.amount[1];
    expect(tbm(local) / tbm(base)).toBeCloseTo(0.8 * 1.1);
    expect(veh(local) / veh(base)).toBeCloseTo(0.92 * 1.1);
  });

  it("costs a street line: stops, bus lanes, trolley wires, vehicles and service", () => {
    const e = estimate({
      railway: null,
      view: null,
      reports: {},
      streetLines: STREET.lines,
      prefs: {},
      prices: UNIT,
    });
    expect(e.modes).toEqual(["trolleybus"]);
    const line = e.lines[0]!;
    expect(line).toMatchObject({ name: "Route 7", lengthKm: 3 });
    // Cycle: 25 min running + 3 × 20 s dwell + 2 × 5 min layover = 36 min; every 10 min → 4 vehicles.
    expect(line.inService).toBe(4);
    const wires = e.items.find((x) => x.label === "Trolley wires")!;
    expect(wires.quantity).toBe(3);
    const lanes = e.items.find((x) => x.category === "street_works" && x.unit === "lane-km")!;
    expect(lanes.quantity).toBe(2);
    expect(e.items.filter((x) => x.category === "stations")[0]!.quantity).toBe(3);
    const totals = perLine(e).get("street:0")!;
    expect(totals.construction[1]).toBeGreaterThan(0);
    expect(totals.operating[1]).toBeGreaterThan(0);
  });

  it("counts a street line's vehicles from its vehicle blocks, as the Timetables tab does", () => {
    // Two directions of 16 min running each: the circuit (32 min + 1 min dwell + 10 min layover = 43 min) over the
    // 10 min peak headway gives 5 vehicles, but a vehicle that arrives at :21 waits for the :30 departure, so
    // each one takes 30 min a direction and the blocks need 6.
    const base = streetView();
    const leg = (index: number, from: number, to: number) => ({
      index,
      from,
      to,
      time_s: 480,
      length_m: 1500,
    });
    const view = {
      ...base,
      time_s: 1920,
      legs: [leg(0, 1, 2), leg(1, 2, 3), leg(2, 3, 2), leg(3, 2, 1)],
      directions: [
        { direction: 0, stops: [1, 2, 3], legs: [0, 1], length_m: 3000, time_s: 960 },
        { direction: 1, stops: [3, 2, 1], legs: [2, 3], length_m: 3000, time_s: 960 },
      ],
      depot_trips: [],
    } as unknown as LineView;
    const line = {
      ...STREET.lines[0]!,
      timing: { headwayMin: 10, offPeakHeadwayMin: 20, dwellS: 20, layoverMin: 5 },
      view,
    } as unknown as SavedStreetLine;
    const e = estimate({
      railway: null,
      view: null,
      reports: {},
      streetLines: [line],
      prefs: {},
      prices: UNIT,
    });
    const wait = paramValue("timetable.max_terminal_wait_min", "*", {})[1];
    const blocks = streetBlocks({ line: lineInput(line)!, layoverMin: 5, hasDepot: false, maxWaitMin: wait });
    const row = fleetRow(
      "Route 7",
      "trolleybus",
      blocks,
      paramValue("mode.spare_share", "trolleybus", {})[1],
    );
    expect(e.lines[0]!.inService).toBe(blocks.length);
    expect(e.lines[0]!.inService).toBeGreaterThan(5);
    expect(e.lines[0]!.fleet).toBe(row.fleet);
  });

  it("gives a track and a station only to the lines that run on them", () => {
    // M1 runs West–East on track 10; M2 runs East–North on track 11, a tunnel, and many more trips.
    const net = railway();
    const north = { ...net.stations[1]!, id: 3, name: "North", x: 2000, y: 2000 };
    const tunnel = {
      ...net.tracks[0]!,
      id: 11,
      name: "Tunnel",
      start: { type: "station" as const, station: 2, end: 1, tracks: [0, 1] },
      end: { type: "station" as const, station: 3, end: 0, tracks: [0, 1] },
    };
    const m2 = { ...net.lines![0]!, id: "M2", name: "M2", stations: [2, 3] };
    const view = railView();
    const tunnelView = {
      ...view.tracks[0]!,
      id: 11,
      levels: [{ from_m: 0, to_m: 2000, level: "underground2" }],
    } as unknown as TrackView;
    const e = estimate({
      railway: {
        ...net,
        stations: [...net.stations, north],
        tracks: [...net.tracks, tunnel],
        lines: [net.lines![0]!, m2],
      },
      view: {
        ...view,
        tracks: [...view.tracks, tunnelView],
        stations: [...view.stations, { id: 3, lonlat: [4.929, 52.388], mode: "metro" }],
      } as unknown as RailView,
      reports: { M1: REPORT, M2: { ...REPORT, id: "M2", trips: 2000 } },
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    const t = perLine(e);
    const tbm = libraryValue("cost.civil.tbm_per_km", "metro")[1] * 1e6;
    // M1's own track has 1.3 km of tunnel, M2's 2 km; East is shared by both.
    const m1 = t.get("rail:M1")!.construction[1];
    const m2c = t.get("rail:M2")!.construction[1];
    expect(m2c - m1).toBeGreaterThan(0.6 * tbm);
    // M1 alone runs on Main, so it carries all of Main, though M2 runs ten times its train-km.
    const main = sum(e.items.filter((x) => x.label.includes("Main")).map((x) => x.amount))[1];
    expect(m1).toBeGreaterThan(main);
    const tunnelOnly = e.items.filter((x) => x.category === "tbm" && x.label.includes("Tunnel"));
    expect(tunnelOnly[0]!.parts).toEqual([{ quantity: 2, lines: ["rail:M2"] }]);
    const stations = e.items.filter((x) => x.category === "stations");
    expect(stations.flatMap((x) => x.parts ?? []).find((p) => p.lines.length === 2)).toBeTruthy();
  });

  it("splits shared infrastructure between rail lines by train-km, and keeps unused track apart", () => {
    const e = rail();
    const t = perLine(e);
    const all = sum(
      e.items
        .filter((x) => x.mode === "metro" && !["service", "maintenance", "overheads"].includes(x.category))
        .map((x) => x.amount),
    );
    expect(t.get("rail:M1")!.construction[1]).toBeCloseTo(all[1]);
    const noLines = estimate({
      railway: { ...railway(), lines: [] },
      view: railView(),
      reports: {},
      streetLines: [],
      prefs: {},
      prices: UNIT,
    });
    expect(perLine(noLines).has(":metro")).toBe(true);
    expect(noLines.notes.join(" ")).toContain("no service lines");
  });
});

function fakeApi(): EconomyApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    countryAt: async (at) => {
      calls.push(`at ${at.join(",")}`);
      return { iso3: "NLD", iso2: "NL", name: "Nederland" };
    },
    countries: async () => [
      { iso3: "DEU", iso2: "DE", name: "Germany" },
      { iso3: "NLD", iso2: "NL", name: "Netherlands" },
    ],
    indicators: async (code) => {
      calls.push(`ind ${code}`);
      return code === "DEU"
        ? { ...ECON, country: { iso3: "DEU", iso2: "DE", name: "Germany" }, ppp: { year: 2024, value: 0.73 } }
        : ECON;
    },
  };
}

const loadRail = async () =>
  ({
    build: () => railView(),
    publishLines: () => ({ timetable: {}, lines: [REPORT], notes: [] }),
    dispose: () => {},
  }) as unknown as RailEngine;

describe("cost tables", () => {
  it("links the prices' currency to Preferences, Currency, where it is chosen", async () => {
    const onOpenCurrency = vi.fn();
    render(
      <CostTables
        railway={railway()}
        streetLines={STREET}
        preferences={{ values: {} }}
        costs={null}
        loadRail={loadRail}
        api={fakeApi()}
        onOpenCurrency={onOpenCurrency}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Change currency" }));
    expect(onOpenCurrency).toHaveBeenCalledTimes(1);
  });

  it("shows the totals per mode and per line in the country's currency, and saves edits to the project", async () => {
    const api = fakeApi();
    const onPreferences = vi.fn();
    const onCosts = vi.fn();
    render(
      <CostTables
        railway={railway()}
        streetLines={STREET}
        preferences={{ values: {} }}
        onPreferences={onPreferences}
        costs={null}
        onCosts={onCosts}
        loadRail={loadRail}
        api={api}
      />,
    );
    const byMode = await screen.findByRole("region", { name: "Per mode" });
    await waitFor(() => expect(within(byMode).getByText("Metro")).toBeTruthy());
    expect(within(byMode).getByText("Trolleybus")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/€/).length).toBeGreaterThan(3));
    expect(api.calls).toContain("ind NLD");
    const byLine = screen.getByRole("region", { name: "Per line" });
    expect(within(byLine).getByText("M1")).toBeTruthy();
    expect(within(byLine).getByText("Route 7")).toBeTruthy();
    const build = screen.getByRole("region", { name: "Construction by type" });
    expect(within(build).getByText("Tunnel, bored (TBM)")).toBeTruthy();
    expect(within(build).getByText("Ramp between levels")).toBeTruthy();

    // One currency only: no switch between the country's and US$.
    expect(screen.queryByRole("tab", { name: "US$" })).toBeNull();

    // A project's own unit cost.
    const field = screen.getByRole("textbox", { name: /Bored tunnel \(TBM\), Metro/ });
    fireEvent.change(field, { target: { value: "120" } });
    fireEvent.blur(field);
    expect(onPreferences).toHaveBeenCalledWith({ values: { "cost.civil.tbm_per_km.metro": 120 } });

    // Another country.
    fireEvent.change(screen.getByLabelText("Country"), { target: { value: "DEU" } });
    expect(onCosts).toHaveBeenCalledWith({ country: "DEU" });
  });

  it("prices in the project's country, not where the drawing began (B052)", async () => {
    const api = fakeApi();
    render(
      <CostTables
        railway={railway()}
        streetLines={STREET}
        preferences={{ values: {} }}
        costs={null}
        country="DE"
        loadRail={loadRail}
        api={api}
      />,
    );
    await waitFor(() => expect(api.calls).toContain("ind DE"));
    expect(api.calls.some((c) => c.startsWith("at "))).toBe(false);
  });

  it("warns when a project's unit cost is outside the library range", async () => {
    render(
      <CostTables
        railway={railway()}
        streetLines={STREET}
        preferences={{ values: { "cost.civil.tbm_per_km.metro": 10 } }}
        costs={null}
        loadRail={loadRail}
        api={fakeApi()}
      />,
    );
    // 10 against 40–200 US$ million per km (the Damascus cut-and-cover slip).
    expect(
      await screen.findByText(/Outside the library range of 40–200: check the value and its unit\./),
    ).toBeTruthy();
    expect(outsideLibraryRange(10, [40, 80, 200])).toBe(true);
    expect(outsideLibraryRange(120, [40, 80, 200])).toBe(false);
    expect(outsideLibraryRange(250, [40, 80, 200])).toBe(true);
    expect(outsideLibraryRange(undefined, [40, 80, 200])).toBe(false);
    expect(outsideLibraryRange(3, [5, 5, 5])).toBe(false);
  });

  it("shows every amount in the project's currency, converted through the US dollar", async () => {
    const onEstimate = vi.fn();
    render(
      <CostTables
        railway={railway()}
        streetLines={STREET}
        preferences={{ values: {} }}
        costs={null}
        currency={{ code: "CHF", perUsd: 0.9, year: 2024, own: false }}
        onEstimate={onEstimate}
        loadRail={loadRail}
        api={fakeApi()}
      />,
    );
    await waitFor(() => expect(screen.getAllByText(/CHF/).length).toBeGreaterThan(3));
    expect(await screen.findByText(/CHF at 0\.9783 per EUR/)).toBeTruthy();
    expect(screen.queryAllByText(/€/)).toHaveLength(0);
    // The benefit tables get the estimate in CHF and the factor from EUR.
    await waitFor(() => expect(onEstimate.mock.lastCall?.[1].currency).toBe("CHF"));
    expect(onEstimate.mock.lastCall?.[3]).toBeCloseTo(0.9 / 0.92);
    // Only once the country's figures are in: no interim estimate at other prices went out first.
    for (const call of onEstimate.mock.calls) expect(call[2]).not.toBeNull();
  });

  it("draws the charts, sorts lines and opens and closes groups", async () => {
    render(
      <CostTables
        railway={railway()}
        streetLines={STREET}
        preferences={{ values: {} }}
        costs={null}
        loadRail={loadRail}
        api={fakeApi()}
      />,
    );
    const chart = await screen.findByRole("figure", { name: "Construction by mode" });
    await waitFor(() => expect(within(chart).getAllByRole("img").length).toBeGreaterThan(3));
    // The railway is built a moment after the street lines are costed (the page answers in between).
    await waitFor(() => {
      fireEvent.focus(within(chart).getAllByRole("img")[0]!);
      expect(screen.getByRole("tooltip").textContent).toContain("Track and structures");
    });
    expect(screen.getByRole("figure", { name: "Construction by type" })).toBeTruthy();

    // Sort lines by name: A–Z, then Z–A.
    const byLine = screen.getByRole("region", { name: "Per line" });
    const names = () =>
      within(byLine)
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.querySelector("td")!.textContent);
    fireEvent.click(within(byLine).getByRole("button", { name: /^Line/ }));
    expect(names()).toEqual(["M1", "Route 7"]);
    fireEvent.click(within(byLine).getByRole("button", { name: /^Line/ }));
    expect(names()).toEqual(["Route 7", "M1"]);

    // Item lists start closed; a group opens on its own and with "Expand all"; a mode closes.
    const build = screen.getByRole("region", { name: "Construction by type" });
    expect(within(build).queryByText("Main, double track")).toBeNull();
    fireEvent.click(within(build).getByRole("button", { name: /Tunnel, bored \(TBM\)/ }));
    expect(within(build).getByText("Main, double track")).toBeTruthy();
    fireEvent.click(within(build).getByRole("button", { name: "Expand all" }));
    expect(within(build).getAllByText("Main, double track").length).toBeGreaterThan(1);
    fireEvent.click(within(build).getByRole("button", { name: "Collapse all" }));
    expect(within(build).queryByText("Main, double track")).toBeNull();
    fireEvent.click(within(build).getByRole("button", { name: /^Metro/ }));
    expect(within(build).queryByRole("button", { name: /Tunnel, bored/ })).toBeNull();
    fireEvent.click(within(build).getByRole("button", { name: "Largest first" }));
    expect(within(build).getByRole("button", { name: "Largest first" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("says when there is nothing to cost", async () => {
    render(
      <CostTables
        railway={null}
        streetLines={null}
        preferences={null}
        costs={null}
        loadRail={loadRail}
        api={fakeApi()}
      />,
    );
    expect(await screen.findByText(/Nothing to cost yet/)).toBeTruthy();
  });

  it("does not say there is nothing to cost before the drawings were calculated (B105)", async () => {
    render(
      <CostTables
        railway={null}
        streetLines={null}
        preferences={null}
        costs={null}
        loadRail={loadRail}
        api={fakeApi()}
        notCalculated
      />,
    );
    await screen.findByText(/Construction and operating cost/i).catch(() => undefined);
    expect(screen.queryByText(/Nothing to cost yet/)).toBeNull();
  });
});
