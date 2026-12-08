import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CountReport } from "../src/features/road-sim/CountReport";
import { roadTables } from "../src/features/road-sim/export";
import { matrixTraffic } from "../src/features/road-sim/scenario";
import type { CountFit, RoadResult } from "../src/features/road-sim/types";
import { compass, CountForm, CountList } from "../src/features/traffic-counts/CountPanel";
import { direction, matrixForRun, parseCountsCsv, parseMatrixCsv } from "../src/features/traffic-counts/csv";
import type { TrafficCount, TrafficCountsDoc } from "../src/features/traffic-counts/types";
import { zoneCentres } from "../src/workspace/SimulatorPanel";

afterEach(cleanup);

let n = 0;
const id = () => `c${++n}`;

describe("traffic counts from CSV", () => {
  it("reads directions as degrees or compass words, empty for both ways", () => {
    expect(direction("90")).toBe(90);
    expect(direction("NE")).toBe(45);
    expect(direction("sw")).toBe(225);
    expect(direction("")).toBeNull();
    expect(direction("sideways")).toBeUndefined();
  });

  it("reads street and junction counts, skips the header and reports bad rows", () => {
    const r = parseCountsCsv(
      [
        "name,kind,lon,lat,direction,from,to,cars",
        "Main St,street,13.40,52.52,N,07:00,08:00,640",
        "Market sq;junction;13.41;52.53;;16:00;18:00;2100",
        "Bad,street,abc,52.5,,07:00,08:00,10",
        "Late,street,13.4,52.5,,09:00,08:00,10",
      ].join("\n"),
      id,
    );
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({
      name: "Main St",
      kind: "street",
      lonlat: [13.4, 52.52],
      towards_deg: 0,
      from_s: 25_200,
      to_s: 28_800,
      cars: 640,
    });
    expect(r.items[1]).toMatchObject({ kind: "junction", towards_deg: null, from_s: 57_600, cars: 2100 });
    expect(r.bad).toEqual([4, 5]);
  });

  it("reads a car matrix, dropping zero and same-zone rows", () => {
    const r = parseMatrixCsv("from,to,cars_h\nA,B,120\nB,A,0\nA,A,30\nB,C,x\nC,A,15.5\n", "am.csv");
    expect(r.items).toEqual([
      ["A", "B", 120],
      ["C", "A", 15.5],
    ]);
    expect(r.bad).toEqual([5]);
    expect(r.matrix.name).toBe("am.csv");
  });

  it("turns the matrix into zone indices, leaving out unknown zones", () => {
    const out = matrixForRun(
      {
        name: "m",
        rows: [
          ["A", "B", 100],
          ["B", "X", 5],
          ["B", "A", 80],
        ],
      },
      [
        { id: "A", lonlat: [13.4, 52.5] },
        { id: "B", lonlat: [13.5, 52.5] },
      ],
    );
    expect(out.zones.map((z) => z.id)).toEqual(["A", "B"]);
    expect(out.trips).toEqual([
      [0, 1, 100],
      [1, 0, 80],
    ]);
    expect(out.unknown).toBe(1);
  });

  it("takes zone centres from the own zones and the picked demand run", () => {
    const own = {
      source: "own",
      zones: [
        {
          id: "Z1",
          name: "Z1",
          values: {},
          ring: [
            [0, 0],
            [2, 0],
            [2, 2],
            [0, 2],
            [0, 0],
          ],
        },
      ],
    } as unknown as Parameters<typeof zoneCentres>[0];
    const run = {
      zones: [{ id: "R1", lonlat: [5, 6] as [number, number] }, { lonlat: [1, 1] as [number, number] }],
    };
    expect(zoneCentres(own, run)).toEqual([
      { id: "R1", lonlat: [5, 6] },
      { id: "Z1", lonlat: [1, 1] },
    ]);
  });
});

const COUNT: TrafficCount = {
  id: "k1",
  name: "Main St",
  kind: "street",
  way: 7,
  lonlat: [13.4, 52.52],
  towards_deg: 90,
  from_s: 25_200,
  to_s: 28_800,
  cars: 600,
};

describe("the road run's background traffic", () => {
  it("adds nothing for the streets' peaks", () => {
    expect(matrixTraffic({ source: "streets" }, undefined)).toEqual({});
  });

  it("sends the demand run with the counts and the library's values", () => {
    const t = matrixTraffic({ source: "demand", runId: "r-1", counts: [COUNT] }, undefined);
    expect(t.matrix).toEqual({ demand_run_id: "r-1" });
    expect(t.counts).toEqual([
      {
        id: "k1",
        name: "Main St",
        kind: "street",
        way: 7,
        lonlat: [13.4, 52.52],
        towards_deg: 90,
        from_s: 25_200,
        to_s: 28_800,
        cars: 600,
      },
    ]);
    expect(t.connector_m).toBe(300);
    expect(t.reroute_period_s).toBe(60);
    expect(t.geh_ok).toBe(5);
  });

  it("sends an uploaded matrix only when it has trips between two zones", () => {
    const zones = [
      { id: "A", lonlat: [0, 0] as [number, number] },
      { id: "B", lonlat: [1, 0] as [number, number] },
    ];
    expect(matrixTraffic({ source: "upload", zones, trips: [], counts: [] }, undefined)).toEqual({});
    const t = matrixTraffic({ source: "upload", zones, trips: [[0, 1, 50]], counts: [] }, undefined);
    expect(t.matrix).toEqual({ zones, trips: [[0, 1, 50]] });
  });
});

describe("entering counts", () => {
  it("adds a count for a street in the chosen direction", () => {
    const onChange = vi.fn();
    render(
      <CountForm
        target={{ kind: "street", name: "Main St", way: 7, lonlat: [13.4, 52.52], directions: [90, 270] }}
        counts={[]}
        editable
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "270" } });
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "450" } });
    fireEvent.click(screen.getByRole("button", { name: "Add count" }));
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        kind: "street",
        way: 7,
        towards_deg: 270,
        from_s: 25_200,
        to_s: 28_800,
        cars: 450,
      }),
    ]);
  });

  it("lists the counts and the uploaded matrix", () => {
    const doc: TrafficCountsDoc = { counts: [COUNT], matrix: { name: "am.csv", rows: [["A", "B", 10]] } };
    render(<CountList doc={doc} editable onChange={() => {}} />);
    expect(screen.getByRole("heading", { name: "Traffic counts · 1" })).toBeTruthy();
    expect(screen.getByText(/am\.csv, zone pairs: 1/)).toBeTruthy();
    expect(compass(85)).toBe("e");
  });
});

describe("count results", () => {
  const FIT: CountFit = {
    geh_ok: 5,
    share_ok: 0.5,
    counts: [
      { ...COUNT, counted_h: 600, modelled_h: 590, geh: 0.4 },
      { ...COUNT, id: "k2", name: "Ring", towards_deg: null, counted_h: 900, modelled_h: 600, geh: 10.95 },
      { ...COUNT, id: "k3", name: "Gone", towards_deg: null, counted_h: 100, modelled_h: null, geh: null },
    ],
  };

  it("shows the worst counts first and the ones not found", () => {
    render(
      <CountReport
        fit={FIT}
        traffic={{ cars: 900, matrix_cars: 1000, target_car_km: 0, sampled_car_km: 0 }}
      />,
    );
    expect(screen.getByText(/50% of counts are met \(GEH below 5\)/)).toBeTruthy();
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent?.slice(0, 4))).toEqual(["Ring", "Main", "Gone"]);
    expect(rows[2]!.textContent).toContain("not found");
    expect(screen.getByText(/Counts not found on the simulated streets: 1/)).toBeTruthy();
  });

  it("exports the counts as a Parquet table", () => {
    const result = { lines: [], events: [], notes: [], counts: FIT } as unknown as RoadResult;
    const counts = roadTables(result, null).find((t) => t.name === "counts")!;
    expect(counts.columns.find((c) => c.name === "count_id")!.values).toEqual(["k1", "k2", "k3"]);
    expect(counts.columns.find((c) => c.name === "modelled_h")!.values).toEqual([590, 600, null]);
  });
});
