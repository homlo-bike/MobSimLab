import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportFile, GisExport } from "../src/features/gis-export/GisExport";
import type { Layer } from "../src/features/gis-export/layers";
import { readZip } from "../src/features/gtfs/zip";
import type { StreetLinesDoc } from "../src/features/street-lines/saved";
import { consoleText, withConsole } from "./console";

afterEach(cleanup);

const streetLines = {
  lines: [
    {
      name: "7",
      profile: { mode: "bus" },
      timing: { headwayMin: 6, offPeakHeadwayMin: 12 },
      view: {
        points: [
          { id: 1, seq: 0, kind: "end_stop", name: "West", lonlat: [7, 50] },
          { id: 2, seq: 1, kind: "end_stop", name: "East", lonlat: [7.002, 50] },
        ],
        legs: [
          {
            index: 0,
            from: 1,
            to: 2,
            coords: [
              [7, 50],
              [7.002, 50],
            ],
          },
        ],
        directions: [{ direction: 0, stops: [1, 2], legs: [0], length_m: 143, time_s: 40 }],
        length_m: 143,
        time_s: 40,
      },
    },
  ],
} as unknown as StreetLinesDoc;

describe("GIS export", () => {
  it("downloads the network in the format of the button pressed", async () => {
    const save = vi.fn();
    render(
      <GisExport
        projectName="Test City"
        streetLines={streetLines}
        railway={null}
        depots={null}
        save={save}
      />,
    );
    expect(screen.getByRole("heading", { name: "Export the network for GIS" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "GeoPackage" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [blob, name] = save.mock.calls[0] as [Blob, string];
    expect(name).toBe("test-city-network.gpkg");
    expect(new TextDecoder().decode((await blob.arrayBuffer()).slice(0, 15))).toBe("SQLite format 3");
    fireEvent.click(screen.getByRole("button", { name: "Shapefile (zip)" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![1]).toBe("test-city-network-shapefile.zip");
    fireEvent.click(screen.getByRole("button", { name: "KML" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(await (save.mock.calls[2]![0] as Blob).text()).toContain("<name>Test City</name>");
  });

  it("says so when the project has nothing to export", async () => {
    const save = vi.fn();
    render(
      withConsole(
        <GisExport projectName="Empty" streetLines={null} railway={null} depots={null} save={save} />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "GeoJSON (zip)" }));
    await waitFor(() => expect(consoleText()).toContain("nothing to export"));
    expect(save).not.toHaveBeenCalled();
  });

  it("puts the files of every layer in the zip", async () => {
    const layers: Layer[] = ["a", "b"].map((name) => ({
      name,
      title: name,
      geometry: "Point",
      fields: [{ name: "name", type: "text" }],
      features: [{ geometry: [7, 50], values: [name] }],
    }));
    const shp = await readZip(exportFile(layers, "shp", "x").data as Uint8Array, () => true);
    expect(Object.keys(shp).sort()).toEqual(
      ["a", "b"].flatMap((n) => ["cpg", "dbf", "prj", "shp", "shx"].map((e) => `${n}.${e}`)),
    );
    const gj = await readZip(exportFile(layers, "geojson", "x").data as Uint8Array, () => true);
    expect(JSON.parse(gj["b.geojson"]!).features[0].properties.name).toBe("b");
  });
});
