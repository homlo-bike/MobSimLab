import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Map as MapLibreMap } from "maplibre-gl";
import { compass, JunctionTable, junctionRows, turnArrows } from "../src/features/road-sim/JunctionReport";
import { junctionGeoJson, LOS_COLOURS } from "../src/features/road-sim/junctionMap";
import { roadTables } from "../src/features/road-sim/export";
import type { JunctionReport, RoadResult } from "../src/features/road-sim/types";

afterEach(cleanup);

const H = 3600;

function junction(
  id: string,
  los: JunctionReport["los"],
  delay: number,
  kind: JunctionReport["kind"] = "signal",
) {
  return {
    id,
    kind,
    name: id === "x" ? "" : `Main / ${id}`,
    lonlat: [8.5, 47.37],
    delay_s: delay,
    los,
    approaches: [
      {
        street: "Main",
        from_deg: 268,
        groups: [
          {
            turns: "LT",
            bus: false,
            lanes: 2,
            volume_pcph: 800,
            capacity_pcph: 1000,
            vc: 0.8,
            delay_s: delay,
            queue_m: 60,
            los,
          },
          {
            turns: "T",
            bus: true,
            lanes: 1,
            volume_pcph: 24,
            capacity_pcph: 900,
            vc: 0.027,
            delay_s: 3,
            queue_m: 0,
            los: "A",
          },
        ],
      },
    ],
  } as JunctionReport;
}

describe("junction report", () => {
  it("names where an approach comes from and its turns", () => {
    expect(compass(0)).toBe("N");
    expect(compass(268)).toBe("W");
    expect(compass(350)).toBe("N");
    expect(compass(135)).toBe("SE");
    expect(turnArrows("LTR")).toBe("↰↑↱");
    expect(junctionRows([junction("a", "C", 30)]).map((r) => [r.turns, r.from])).toEqual([
      ["LT", "W"],
      ["T", "W"],
    ]);
  });

  it("colours each junction on the map by its worst level of service", () => {
    const g = junctionGeoJson([junction("a", "F", 90)]);
    expect(g.features[0]!.properties).toEqual({ id: "a", los: "F", color: LOS_COLOURS.F });
    expect(g.features[0]!.geometry.coordinates).toEqual([8.5, 47.37]);
  });

  it("lists every lane group, sorts by a column, names its control and shows a junction on the map", () => {
    let added = false;
    const map = {
      isStyleLoaded: () => true,
      getSource: vi.fn(() => (added ? { setData: vi.fn() } : undefined)),
      addSource: vi.fn(() => {
        added = true;
      }),
      addLayer: vi.fn(),
      getLayer: vi.fn(() => true),
      removeLayer: vi.fn(),
      removeSource: vi.fn(),
    };
    const onShow = vi.fn();
    const { unmount } = render(
      <JunctionTable
        junctions={[
          junction("a", "F", 90),
          junction("b", "B", 12, "roundabout"),
          junction("x", "A", 5, "give_way"),
        ]}
        map={map as unknown as MapLibreMap}
        onShow={onShow}
      />,
    );
    expect(map.addSource).toHaveBeenCalledWith("road-junctions", expect.anything());
    const table = screen.getByRole("table");
    const firstCells = () =>
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((r) => within(r).getAllByRole("cell").at(-3)!.textContent);
    expect(within(table).getAllByRole("row")).toHaveLength(7);
    expect(within(table).getAllByText("Roundabout")).toHaveLength(2);
    expect(within(table).getAllByText("Junction without a name")).toHaveLength(2);
    expect(within(table).getAllByText("Bus lane")).toHaveLength(3);
    fireEvent.click(within(table).getByRole("button", { name: /Delay/ }));
    expect(firstCells()[0]).toBe("90.0 s");
    fireEvent.click(within(table).getByRole("button", { name: /Delay/ }));
    expect(firstCells()[0]).toBe("3.0 s");
    fireEvent.click(within(table).getAllByRole("button", { name: "Main / a" })[0]!);
    expect(onShow).toHaveBeenCalledWith([8.5, 47.37]);
    unmount();
    expect(map.removeSource).toHaveBeenCalledWith("road-junctions");
  });

  it("downloads the junctions of both peaks in one table, and the second peak's other tables apart", () => {
    const base = {
      notes: [],
      lines: [],
      events: [],
      network: null,
      traffic: null,
      run: { from_s: 7 * H, to_s: 9 * H },
      junctions: [junction("a", "C", 30)],
    } as unknown as RoadResult;
    const result = {
      ...base,
      second: { ...base, run: { from_s: 16 * H, to_s: 18 * H }, junctions: [junction("b", "E", 70)] },
    } as unknown as RoadResult;
    const tables = roadTables(result, null);
    const t = tables.find((x) => x.name === "junctions")!;
    const col = (name: string) => t.columns.find((c) => c.name === name)!.values;
    expect(col("peak_from_s")).toEqual([7 * H, 7 * H, 16 * H, 16 * H]);
    expect(col("junction")).toEqual(["Main / a", "Main / a", "Main / b", "Main / b"]);
    expect(col("los")).toEqual(["C", "A", "E", "A"]);
    expect(col("bus_lane")).toEqual(["no", "yes", "no", "yes"]);
    expect(tables.filter((x) => x.name === "junctions")).toHaveLength(1);
    expect(roadTables(base, null).map((x) => x.name)).toContain("junctions");
  });
});
