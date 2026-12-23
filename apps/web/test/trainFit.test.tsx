import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccessRules } from "../src/features/railways/platformAccess";
import { addLine } from "../src/features/railways/serviceLines";
import { lineInfra, parseSupply, takesSupply, trainFits } from "../src/features/railways/trainFit";
import { reasonText, supplyText, TrainPicker } from "../src/features/railways/TrainPicker";
import { TRAINS } from "../src/features/railways/trains";
import type {
  CatalogueTrain,
  ModeParams,
  Network,
  RailView,
  ServiceLine,
  Track,
} from "../src/features/railways/types";
import { translate } from "../src/i18n/i18n";
import type { MessageKey } from "../src/i18n/messages";

const rules = {
  stopping_tolerance_m: 5,
  platform_height_mm: 550,
  vehicle_floor_height_mm: 550,
} as AccessRules;
const t = (key: MessageKey, vars?: Record<string, string | number>) => translate("en", key, vars);

const train = (over: Partial<CatalogueTrain> = {}): CatalogueTrain => ({
  id: "t",
  name: "T",
  mode: "regional_rail",
  length_m: 60,
  top_speed_kmh: 160,
  power_kw: null,
  empty_mass_t: null,
  capacity: 300,
  width_m: null,
  floor_height_mm: null,
  electric_only: true,
  gauge_mm: 1435,
  supply: ["ocl-25kv-50hz"],
  ...over,
});

const params = (over: Partial<ModeParams> = {}) =>
  ({ gauge_mm: 1435, electrification: "ocl-25kv-50hz", ...over }) as ModeParams;

const station = (id: number, name: string, length: number) => ({
  id,
  name,
  x: id * 1000,
  y: 0,
  rotation_deg: 0,
  level: "street",
  side_platforms: 2,
  island_platforms: 0,
  platform_length_m: length,
});

const at = (station: number) => ({ type: "station", station, end: 0, tracks: [] }) as Track["start"];
/** A running track from station 1 to station 2, the line's way. */
const track = (over: Partial<Track> = {}) =>
  ({ id: 1, power: "auto", use: "running", start: at(1), end: at(2), ...over }) as Track;
const gauge = (mm: number) => ({ osm_source: { gauge_mm: mm } as Track["osm_source"] });

const net = (tracks: Track[] = [track()]): Network =>
  ({
    mode: "regional_rail",
    stations: [station(1, "Kanawat", 120), station(2, "Qadam", 200), station(3, "Dera", 200)],
    tracks,
    switches: [],
  }) as unknown as Network;

const line = (over: Partial<ServiceLine> = {}) =>
  ({ id: "l1", stations: [1, 2], units: 1, ...over }) as ServiceLine;

describe("parseSupply and takesSupply", () => {
  it("takes supply ids apart", () => {
    expect(parseSupply("ocl-25kv-50hz")).toEqual({ kind: "ocl", volts: 25000, current: "50" });
    expect(parseSupply("ocl-15kv-16-7hz")).toEqual({ kind: "ocl", volts: 15000, current: "16.7" });
    expect(parseSupply("third-rail-750v-dc")).toEqual({ kind: "third-rail", volts: 750, current: "dc" });
    expect(parseSupply("trolley-750v-dc")).toBeNull();
  });
  it("needs the same kind, voltage and current", () => {
    expect(takesSupply("ocl-25kv-50hz", ["ocl-25kv-50hz", "ocl-750v-dc"])).toBe(true);
    expect(takesSupply("ocl-25kv-50hz", ["ocl-15kv-16-7hz"])).toBe(false);
    expect(takesSupply("ocl-750v-dc", ["third-rail-750v-dc"])).toBe(false);
    expect(takesSupply("ocl-1500v-dc", ["ocl-3000v-dc"])).toBe(false);
  });
  it("counts 600 V and 750 V DC as one (EN 50163)", () => {
    expect(takesSupply("ocl-750v-dc", ["ocl-600v-dc"])).toBe(true);
    expect(takesSupply("ocl-1500v-dc", ["ocl-750v-dc"])).toBe(false);
  });
  it("matches the kind alone where the line's voltage is unknown", () => {
    expect(takesSupply("ocl", ["ocl-1500v-dc"])).toBe(true);
    expect(takesSupply("third-rail", ["ocl-1500v-dc"])).toBe(false);
  });
});

describe("lineInfra", () => {
  it("reads the gauges and systems of the track the line runs on, not of other lines", () => {
    const doc = net([
      track({ id: 1 }),
      // Another line's branch on to Dera, metre gauge without wires.
      track({ id: 2, start: at(2), end: at(3), power: "none", ...gauge(1000) }),
    ]);
    expect(lineInfra(doc, line(), () => params())).toEqual({
      gauges: [1435],
      systems: ["ocl-25kv-50hz"],
      unpowered: false,
    });
  });
  it("takes the shortest way through switches, past storage and abandoned track", () => {
    const doc = {
      ...net([
        // 1 → switch 9 on track 1 → track 2 → station 2 (short); track 3 is a long way round from 1 to 2.
        track({ id: 1, end: at(3) }),
        track({
          id: 2,
          start: { type: "switch", switch: 9, leg: 1 } as Track["start"],
          end: at(2),
          ...gauge(1050),
        }),
        track({ id: 3, ...gauge(1520) }),
        track({ id: 4, use: "storage", ...gauge(1000) }),
        track({ id: 5, existing_track: "abandoned", ...gauge(1067) }),
      ]),
      switches: [{ id: 9, track: 1, s: 100 }],
    } as unknown as Network;
    const lengths = new Map([
      [1, 1000],
      [2, 200],
      [3, 5000],
      [4, 10],
      [5, 10],
    ]);
    expect(lineInfra(doc, line(), () => params(), lengths).gauges).toEqual([1050, 1435]);
  });
  it("does not reverse from one leg of a turnout into the other", () => {
    // Turnout 9 on track 1 (1 → 3) faces increasing chainage: its branch (track 2, unwired) leaves ahead of it.
    // From Dera (3) back to the turnout and into the branch would reverse: the way to Qadam is the long track 3.
    const sw = (over: object) => ({ type: "switch", switch: 9, leg: 1, ...over }) as Track["start"];
    const doc = {
      ...net([
        track({ id: 1, end: at(3) }),
        track({ id: 2, start: sw({}), end: at(2), power: "none" }),
        track({ id: 3, start: at(3), end: at(2) }),
      ]),
      switches: [{ id: 9, kind: "turnout", track: 1, s: 900, direction: 1 }],
    } as unknown as Network;
    const lengths = new Map([
      [1, 1000],
      [2, 50],
      [3, 5000],
    ]);
    const l = line({ stations: [3, 2] });
    expect(lineInfra(doc, l, () => params(), lengths).unpowered).toBe(false);
    // From Kanawat (1) the branch is ahead: it is the way.
    expect(lineInfra(doc, line({ stations: [1, 2] }), () => params(), lengths).unpowered).toBe(true);
  });
  it("adds the track at both stops of a leg no track joins", () => {
    const doc = net([
      track({ id: 1 }),
      track({ id: 2, start: at(3), end: null, ...gauge(1000), power: "none" }),
    ]);
    const infra = lineInfra(doc, line({ stations: [1, 2, 3] }), () => params());
    expect(infra.gauges).toEqual([1000, 1435]);
    expect(infra.unpowered).toBe(true);
  });
  it("reads the mode's running track for a line without stops", () => {
    const doc = net([track({ id: 1, ...gauge(1000) })]);
    expect(lineInfra(doc, line({ stations: [] }), () => params()).gauges).toEqual([1000]);
  });
  it("falls back to the track at the stops when no track joins them", () => {
    const doc = net([track({ id: 1, end: null, ...gauge(1000) })]);
    expect(lineInfra(doc, line(), () => params()).gauges).toEqual([1000]);
  });
  it("sees track without wires on the way", () => {
    expect(lineInfra(net([track({ power: "none" })]), line(), () => params()).unpowered).toBe(true);
    expect(lineInfra(net([]), line(), () => params({ electrification: "none" })).unpowered).toBe(true);
  });
  it("knows third rail track and an overhead line on a third-rail mode", () => {
    const third = params({ electrification: "third-rail-750v-dc" });
    expect(lineInfra(net([track()]), line(), () => third).systems).toEqual(["third-rail-750v-dc"]);
    expect(lineInfra(net([track({ power: "overhead" })]), line(), () => third).systems).toEqual(["ocl"]);
  });
  it("checks nothing without design values", () => {
    expect(lineInfra(net(), line(), () => undefined)).toEqual({ gauges: [], systems: [], unpowered: false });
  });
});

describe("trainFits", () => {
  const judge = (doc: Network, tr: CatalogueTrain, l = line()) =>
    trainFits(
      doc,
      l,
      [tr],
      lineInfra(doc, l, () => params()),
      () => rules,
    )[0]!;

  it("lets a train that fits through", () => {
    expect(judge(net(), train())).toEqual({
      train: train(),
      reasons: [],
      unchecked: [],
      checks: { gauge: "ok", power: "ok", length: "ok", step: "unknown" },
      notes: [],
    });
  });
  it("colours each check: a step to board and a neighbouring DC system are inconvenient", () => {
    const dc = (over: Partial<ModeParams> = {}) => params({ electrification: "ocl-750v-dc", ...over });
    const r = {
      ...rules,
      level_gap_vertical_mm: 50,
      level_gap_horizontal_mm: 75,
      step_gap_horizontal_mm: 200,
      step_above_platform_mm: 230,
      step_below_platform_mm: 160,
    };
    const l = line();
    const doc = net();
    const f = trainFits(
      doc,
      l,
      [train({ supply: ["ocl-600v-dc"], floor_height_mm: 700 })],
      lineInfra(doc, l, () => dc()),
      () => r,
    )[0]!;
    expect(f.reasons).toEqual([]);
    expect(f.checks).toEqual({ gauge: "ok", power: "warn", length: "ok", step: "warn" });
    expect(f.notes).toEqual([
      { kind: "close", train: ["ocl-600v-dc"], line: ["ocl-750v-dc"] },
      { kind: "step", station: "Kanawat", step_mm: 150 },
    ]);
    const g = trainFits(
      doc,
      l,
      [train({ gauge_mm: null, length_m: 150 })],
      lineInfra(doc, l, () => params()),
      () => r,
    )[0]!;
    expect(g.checks).toMatchObject({ gauge: "unknown", length: "bad" });
  });
  it("leaves out a train longer than the shortest platform, with the units coupled", () => {
    expect(judge(net(), train({ length_m: 120 })).reasons).toEqual([
      { kind: "length", station: "Kanawat", platform_m: 120, needed_m: 125 },
    ]);
    expect(judge(net(), train(), line({ units: 2 })).reasons).toEqual([
      { kind: "length", station: "Kanawat", platform_m: 120, needed_m: 125 },
    ]);
  });
  it("leaves out another gauge, within 5 mm counting as the same", () => {
    expect(judge(net(), train({ gauge_mm: 1000 })).reasons).toEqual([
      { kind: "gauge", train_mm: 1000, line_mm: [1435] },
    ]);
    expect(judge(net(), train({ gauge_mm: 1432 })).reasons).toEqual([]);
  });
  it("leaves out an electric train on a railway without power, but not a diesel or dual-mode one", () => {
    const doc = net([track({ power: "none" })]);
    expect(judge(doc, train()).reasons).toEqual([{ kind: "unpowered" }]);
    expect(judge(doc, train({ electric_only: false, supply: null })).reasons).toEqual([]);
  });
  it("leaves out a train for another supply system", () => {
    expect(judge(net(), train({ supply: ["ocl-15kv-16-7hz"] })).reasons).toEqual([
      { kind: "supply", train: ["ocl-15kv-16-7hz"], line: ["ocl-25kv-50hz"] },
    ]);
  });
  it("lists a train the catalogue says too little about as not checked", () => {
    const f = judge(net(), train({ gauge_mm: null, supply: null }));
    expect(f.reasons).toEqual([]);
    expect(f.unchecked).toEqual(["gauge", "supply"]);
  });
  it("judges every catalogue train quickly", () => {
    const doc = net();
    const start = performance.now();
    for (let i = 0; i < 20; i++)
      trainFits(
        doc,
        line(),
        TRAINS,
        lineInfra(doc, line(), () => params()),
        () => rules,
      );
    expect((performance.now() - start) / 20).toBeLessThan(20);
  });
});

describe("reason texts", () => {
  it("say why in words", () => {
    expect(supplyText(t, "ocl-25kv-50hz")).toBe("25 kV 50 Hz overhead");
    expect(supplyText(t, "third-rail-750v-dc")).toBe("750 V DC third rail");
    expect(reasonText(t, { kind: "gauge", train_mm: 1000, line_mm: [1435] })).toBe(
      "Built for 1000 mm gauge; the line is 1435 mm.",
    );
    expect(reasonText(t, { kind: "supply", train: ["ocl-15kv-16-7hz"], line: ["ocl-25kv-50hz"] })).toBe(
      "Takes 15 kV 16.7 Hz overhead; the line has 25 kV 50 Hz overhead.",
    );
  });
});

describe("TrainPicker", () => {
  afterEach(cleanup);
  const metro = { gauge_mm: 1435, electrification: "third-rail-750v-dc" } as ModeParams;
  const doc = {
    mode: "metro",
    stations: [station(1, "Kanawat", 80), station(2, "Qadam", 200)],
    tracks: [track()],
  } as unknown as Network;
  const view = { modes: { metro: { params: metro } }, params: metro, stations: [] } as unknown as RailView;
  const open = () => fireEvent.click(screen.getByRole("combobox", { name: "Train" }));

  it("offers the trains that fit first, with icons, and the others greyed under a divider", () => {
    const chosen = vi.fn();
    render(
      <TrainPicker
        doc={doc}
        view={view}
        line={line({ vehicle: "" })}
        designValues={null}
        onChoose={chosen}
      />,
    );
    open();
    const options = screen.getAllByRole("option");
    const fit = options.filter((o) => !o.getAttribute("aria-disabled"));
    const out = options.filter((o) => o.getAttribute("aria-disabled") === "true");
    expect(fit.length).toBeGreaterThan(0);
    expect(out.length).toBeGreaterThan(0);
    expect(options.indexOf(out[0]!)).toBe(fit.length);
    expect(screen.getByText(`Don't fit (${out.length})`)).toBeTruthy();
    // Each option names its four checks for screen readers. A catalogue train whose supply the catalogue does not
    // state (such as the ART Mark II on linear-motor rails) still fits, with its supply "Not checked"; check one
    // whose supply is known.
    const checked = fit.find((o) => !/Not checked/.test(o.textContent ?? ""));
    expect(checked).toBeDefined();
    expect(checked!.textContent).toMatch(/Track gauge: Fits.*Power supply: Fits.*Platform length: Fits/);
    expect(out[0]!.textContent).toMatch(/Platform length: Does not fit/);
    // A train left out cannot be chosen; its reasons show at the foot of the list.
    fireEvent.click(out[0]!);
    expect(chosen).not.toHaveBeenCalled();
    fireEvent.pointerEnter(out[0]!);
    expect(screen.getByRole("listbox").parentElement!.textContent).toMatch(
      /Longer than the platform at Kanawat/,
    );
    fireEvent.click(fit[0]!);
    expect(chosen).toHaveBeenCalledWith(
      fit[0]!.id && TRAINS.find((x) => fit[0]!.textContent!.startsWith(x.name))!.id,
    );
  });

  it("works by keyboard", () => {
    const chosen = vi.fn();
    render(
      <TrainPicker
        doc={doc}
        view={view}
        line={line({ vehicle: "" })}
        designValues={null}
        onChoose={chosen}
      />,
    );
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Train" }), { key: "ArrowDown" });
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(list.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1]!.id);
    fireEvent.keyDown(list, { key: "Enter" });
    expect(chosen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps a chosen train that no longer fits, with a warning", () => {
    const long = TRAINS.filter((x) => x.mode === "metro").sort((a, b) => b.length_m - a.length_m)[0]!;
    render(
      <TrainPicker
        doc={doc}
        view={view}
        line={line({ vehicle: long.id })}
        designValues={null}
        onChoose={() => {}}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Train" }).getAttribute("data-vehicle")).toBe(long.id);
    expect(screen.getByTestId("train-misfit").textContent).toMatch(/Longer than the platform at Kanawat/);
  });
});

describe("addLine", () => {
  it("starts a line with a train for the railway's gauge and power supply", () => {
    const p15 = params({ electrification: "ocl-15kv-16-7hz", platform_length_m: 400 });
    const view = { modes: {}, params: p15, tracks: [{ id: 1, length_m: 900 }] } as unknown as RailView;
    const [d, id] = addLine(net(), 300, { view });
    const chosen = TRAINS.find((x) => x.id === d.lines!.find((l) => l.id === id)!.vehicle)!;
    expect(chosen.electric_only === false || takesSupply("ocl-15kv-16-7hz", chosen.supply ?? [])).toBe(true);
  });
});

describe("TrainPicker with a train of another mode", () => {
  afterEach(cleanup);
  it("warns that the chosen train is of another mode", () => {
    const params = { gauge_mm: 1435, electrification: "ocl-25kv-50hz" } as ModeParams;
    const doc = { ...net(), mode: "regional_rail" } as Network;
    const view = { modes: {}, params, stations: [], tracks: [] } as unknown as RailView;
    const metro = TRAINS.find((x) => x.mode === "metro")!;
    render(
      <TrainPicker
        doc={doc}
        view={view}
        line={line({ vehicle: metro.id })}
        designValues={null}
        onChoose={() => {}}
      />,
    );
    expect(screen.getByTestId("train-misfit").textContent).toMatch(
      /Built for Metro service; the line is Regional rail\./,
    );
  });
});

describe("TrainPicker when nothing fits", () => {
  afterEach(cleanup);
  it("says so under the picker", () => {
    const metro = { gauge_mm: 1435, electrification: "third-rail-750v-dc" } as ModeParams;
    const doc = {
      mode: "metro",
      stations: [station(1, "Kanawat", 10), station(2, "Qadam", 10)],
      tracks: [track()],
    } as unknown as Network;
    const view = { modes: { metro: { params: metro } }, params: metro, stations: [] } as unknown as RailView;
    render(
      <TrainPicker
        doc={doc}
        view={view}
        line={line({ vehicle: "" })}
        designValues={null}
        onChoose={() => {}}
      />,
    );
    expect(screen.getByTestId("train-none").textContent).toBe("No train of the catalogue fits this line.");
  });
});
