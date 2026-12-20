import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MapExports } from "../src/features/schematic/MapExports";
import { Schematic, type SchematicDoc } from "../src/features/schematic/Schematic";
import { schematicNetwork } from "../src/features/schematic/lines";
import { dropView, newView, onlyLayers, putView, viewsOf } from "../src/features/schematic/views";
import { RAILWAY, STREET_LINES } from "./fixtures/schematic";

afterEach(cleanup);

describe("schematic maps per mode", () => {
  it("keeps only the lines of a map's layers and the stations they stop at", () => {
    const net = schematicNetwork(RAILWAY, STREET_LINES);
    const metro = onlyLayers(net, ["metro"]);
    expect(metro.lines.length).toBeGreaterThan(0);
    expect(metro.lines.every((l) => l.layer === "metro")).toBe(true);
    expect(metro.lines.length).toBeLessThan(net.lines.length);
    const used = new Set(metro.lines.flatMap((l) => l.stops));
    expect(used.size).toBe(metro.stations.length);
    for (const l of metro.lines)
      for (const [k, i] of l.stops.entries()) {
        // The same station as in the whole network, numbered afresh.
        const old = net.lines.find((x) => x.id === l.id)!.stops[k]!;
        expect(metro.stations[i]!.key).toBe(net.stations[old]!.key);
      }
    // Every layer: the network as it is.
    expect(onlyLayers(net, ["bus", "brt", "tram", "metro", "regional", "long_distance", "other"])).toBe(net);
    expect(onlyLayers(net, []).lines).toHaveLength(0);
  });

  it("starts a new map from the main map's look, not its moves, and keeps the card picture the main map's", () => {
    const main: SchematicDoc = {
      pins: { centraal: [1, 2] },
      labels: { centraal: 3 },
      mapStyle: "london",
      curves: false,
      areas: [{ id: "a", name: "Zone A", kind: "zone", color: "#dc2626", points: [] }],
      thumb: { w: 1, h: 1, lines: [] } as unknown as SchematicDoc["thumb"],
    };
    const v = newView(main, ["metro"], "Metro");
    expect(v).toMatchObject({ name: "Metro", layers: ["metro"], mapStyle: "london", curves: false });
    expect(v.pins).toEqual({});
    expect(v.labels).toEqual({});
    expect(v.areas).toBeUndefined();
    const withView = { ...main, views: [v] };
    const moved = putView(withView, v.id, {
      ...v,
      pins: { zuidas: [3, 4] },
      thumb: main.thumb,
    } as SchematicDoc);
    expect(viewsOf(moved)[0]).toMatchObject({ id: v.id, name: "Metro", pins: { zuidas: [3, 4] } });
    expect(viewsOf(moved)[0]).not.toHaveProperty("thumb");
    // The main map's own edits are untouched.
    expect(moved.pins).toEqual(main.pins);
    expect(dropView(moved, v.id).views).toBeUndefined();
    // A damaged list reads as none.
    expect(viewsOf({ pins: {}, labels: {}, views: "x" as unknown as [] })).toEqual([]);
  });

  it("adds a map per mode that draws only its lines, renames it, changes its modes and deletes it", () => {
    let saved: SchematicDoc | null = null;
    function Harness() {
      const [doc, setDoc] = useState<SchematicDoc | null>(null);
      return (
        <Schematic
          railway={RAILWAY}
          streetLines={STREET_LINES}
          doc={doc}
          onDoc={(d) => {
            saved = d;
            setDoc(d);
          }}
          projectName="Amstelstad"
        />
      );
    }
    render(<Harness />);
    const strokes = () =>
      screen.getByRole("img", { name: "Schematic network map" }).querySelectorAll(`path[stroke-width="6"]`);
    expect(strokes()).toHaveLength(4);

    // The first mode without a map of its own: bus.
    fireEvent.click(screen.getByRole("button", { name: "New map" }));
    const picker = screen.getByRole("combobox", { name: "Maps" }) as HTMLSelectElement;
    const bus = viewsOf(saved)[0]!;
    expect(bus).toMatchObject({ name: "Bus", layers: ["bus"] });
    expect(picker.value).toBe(bus.id);
    const map = screen.getByRole("img", { name: "Schematic network map" });
    expect(within(map).getByText("Bus 22 · Bus")).toBeTruthy();
    expect(within(map).queryByText("M1 · Metro")).toBeNull();
    expect(strokes()).toHaveLength(1);

    // Its own modes: metro as well.
    fireEvent.click(screen.getByRole("button", { name: "Metro" }));
    expect(viewsOf(saved)[0]!.layers).toEqual(["bus", "metro"]);
    expect(strokes().length).toBeGreaterThan(1);

    fireEvent.change(screen.getByRole("textbox", { name: "Map name" }), {
      target: { value: "Buses and metro" },
    });
    expect(viewsOf(saved)[0]!.name).toBe("Buses and metro");
    expect(screen.getByRole("option", { name: "Buses and metro" })).toBeTruthy();

    // A map without any modes says so and still lets them be picked.
    fireEvent.click(screen.getByRole("button", { name: "Bus" }));
    fireEvent.click(screen.getByRole("button", { name: "Metro" }));
    expect(screen.getByText(/This map has no lines yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Metro" }));
    expect(screen.getByRole("img", { name: "Schematic network map" })).toBeTruthy();

    // Back to the main map: every line, and its own layer switches.
    fireEvent.change(screen.getByRole("combobox", { name: "Maps" }), { target: { value: "" } });
    expect(strokes()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Bus" }));
    expect(saved!.hidden).toEqual(["bus"]);
    expect(viewsOf(saved)[0]!.layers).toEqual(["metro"]);

    fireEvent.change(screen.getByRole("combobox", { name: "Maps" }), { target: { value: bus.id } });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete map" }));
    expect(saved!.views).toBeUndefined();
    expect((screen.getByRole("combobox", { name: "Maps" }) as HTMLSelectElement).value).toBe("");
    vi.restoreAllMocks();
  });

  it("exports each map from Project preferences", async () => {
    const names: string[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    const main: SchematicDoc = { pins: {}, labels: {}, water: false };
    const doc = { ...main, views: [{ ...newView(main, ["metro"], "Metro"), straighten: false }] };
    render(<MapExports railway={RAILWAY} streetLines={STREET_LINES} doc={doc} projectName="Amstelstad" />);
    const row = screen.getByRole("group", { name: "Network map: Metro" });
    fireEvent.click(within(row).getByRole("button", { name: "SVG" }));
    await waitFor(() => expect(names).toEqual(["amstelstad-metro.svg"]), { timeout: 10_000 });
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
