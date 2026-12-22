import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AccessRules } from "../src/features/railways/platformAccess";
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

const track = (over: Partial<Track> = {}) => ({ id: 1, power: "auto", use: "running", ...over }) as Track;

const net = (tracks: Track[] = [track()]): Network =>
  ({
    mode: "regional_rail",
    stations: [station(1, "Kanawat", 120), station(2, "Qadam", 200)],
    tracks,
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
  it("reads the gauges and systems of the line's running track", () => {
    const doc = net([
      track({ id: 1 }),
      track({ id: 2, osm_source: { gauge_mm: 1050 } as Track["osm_source"] }),
      track({ id: 3, use: "storage", osm_source: { gauge_mm: 1000 } as Track["osm_source"] }),
      track({ id: 4, existing_track: "abandoned", osm_source: { gauge_mm: 1520 } as Track["osm_source"] }),
    ]);
    expect(lineInfra(doc, line(), () => params())).toEqual({
      gauges: [1050, 1435],
      systems: ["ocl-25kv-50hz"],
      unpowered: false,
    });
  });
  it("sees a railway without wires", () => {
    const doc = net([track({ power: "none" })]);
    expect(lineInfra(doc, line(), () => params()).unpowered).toBe(true);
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
    expect(judge(net(), train())).toEqual({ train: train(), reasons: [], unchecked: [] });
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

  it("offers only the trains that fit, and says why the others are left out", () => {
    render(
      <TrainPicker
        doc={doc}
        view={view}
        line={line({ vehicle: "" })}
        designValues={null}
        onChoose={() => {}}
      />,
    );
    const options = [...(screen.getByLabelText("Train") as HTMLSelectElement).options].filter((o) => o.value);
    const metros = TRAINS.filter((x) => x.mode === "metro");
    expect(options.length).toBeGreaterThan(0);
    expect(options.length).toBeLessThan(metros.length);
    for (const o of options) expect(TRAINS.find((x) => x.id === o.value)!.length_m).toBeLessThan(80);
    const why = screen.getByTestId("train-fit");
    expect(why.textContent).toMatch(/left out because/);
    expect(why.textContent).toMatch(/Longer than the platform at Kanawat/);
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
    expect((screen.getByLabelText("Train") as HTMLSelectElement).value).toBe(long.id);
    expect(screen.getByTestId("train-misfit").textContent).toMatch(/does not fit this line\..*Longer than the platform at Kanawat/);
  });
});
