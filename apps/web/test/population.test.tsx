import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PopulationApi, PopulationLayer, PopulationOverview } from "../src/features/population/api";
import { csvColumns, formatOf, geojsonFields, guessField } from "../src/features/population/files";
import { latticePixels, legend, scaleTop } from "../src/features/population/mapLayer";
import { PopulationPanel } from "../src/features/population/PopulationPanel";
import { renderWithJobs } from "./withJobs";

afterEach(cleanup);

describe("population files", () => {
  it("tells the format from the name", () => {
    expect(formatOf("pop.TIF")).toBe("geotiff");
    expect(formatOf("zones.geojson")).toBe("geojson");
    expect(formatOf("census.csv")).toBe("csv");
    expect(formatOf("readme.pdf")).toBeNull();
  });

  it("reads CSV columns with any delimiter, and GeoJSON fields", () => {
    expect(csvColumns('﻿"lon";"lat";"people"\n1;2;3')).toEqual(["lon", "lat", "people"]);
    expect(csvColumns("x\ty\tpop\n")).toEqual(["x", "y", "pop"]);
    const gj = JSON.stringify({
      type: "FeatureCollection",
      features: [{ properties: { id: 1, inhabitants: 5 } }, { properties: { id: 2, name: "b" } }],
    });
    expect(geojsonFields(gj)).toEqual(["id", "inhabitants", "name"]);
    expect(geojsonFields("not json")).toEqual([]);
    expect(guessField(["id", "inhabitants"], /pop|inhab|people/i)).toBe("inhabitants");
  });
});

describe("population map layer", () => {
  it("scales to the 98th percentile and leaves empty cells clear", () => {
    expect(scaleTop([])).toBe(1);
    expect(scaleTop([0, 10, -20])).toBe(20);
    const view = {
      grid: { x0: 0, y0: 0, dx: 1, dy: 1, nx: 2, ny: 1, values: [0, 4] },
      cellM: 100,
      bbox: [0, 0, 2, 1] as [number, number, number, number],
    };
    const { pixels, top } = latticePixels(view, false);
    expect(top).toBe(4);
    expect(pixels[3]).toBe(0);
    expect(pixels[7]).toBe(200);
  });

  it("colours a difference blue for more and red for fewer", () => {
    const view = {
      grid: { x0: 0, y0: 0, dx: 1, dy: 1, nx: 2, ny: 1, values: [-5, 5] },
      cellM: 100,
      bbox: [0, 0, 2, 1] as [number, number, number, number],
    };
    const { pixels } = latticePixels(view, true);
    expect(pixels[0]).toBeGreaterThan(pixels[2]!); // red
    expect(pixels[6]).toBeGreaterThan(pixels[4]!); // blue
    const l = legend(true, 10);
    expect(l.map((e) => e.value)).toEqual([-10, -5, 0, 5, 10]);
  });
});

function layer(over: Partial<PopulationLayer>): PopulationLayer {
  return {
    id: "a",
    name: "Census 2022",
    source: "upload",
    kind: "zones",
    status: "ready",
    error: null,
    progress: null,
    licence: "CC BY 4.0",
    sourceUrl: "",
    citation: "",
    confidence: "high",
    referenceYear: 2022,
    resolutionM: null,
    coverage: [0, 0, 1, 1],
    peopleTotal: 1234,
    featureCount: 3,
    isPrimary: false,
    options: {},
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...over,
  };
}

function fakeApi(layers: PopulationLayer[]): PopulationApi & { setPrimary: ReturnType<typeof vi.fn> } {
  const overview: PopulationOverview = {
    area: { bbox: [0, 0, 1, 1] },
    areaKm2: 12345,
    layers,
    choices: {
      worldpopYears: { first: 2015, last: 2030 },
      ghslEpochs: [2020, 2025, 2030],
      ghslResolutions: ["3ss", "30ss"],
      maxUploadMb: 200,
      maxAreaKm2: 10000,
      maxFeatures: 2000000,
    },
  };
  const setPrimary = vi.fn(async (id: string | null) =>
    layers.map((l) => ({ ...l, isPrimary: l.id === id })),
  );
  return {
    overview: vi.fn(async () => overview),
    startImport: vi.fn(),
    upload: vi.fn(),
    layer: vi.fn(),
    retry: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setPrimary,
    lattice: vi.fn(),
    grid: vi.fn(),
    catchments: vi.fn(),
  } as unknown as PopulationApi & { setPrimary: ReturnType<typeof vi.fn> };
}

const noMap = {
  getLayer: () => undefined,
  getSource: () => undefined,
  addSource: vi.fn(),
  addLayer: vi.fn(),
  removeLayer: vi.fn(),
  removeSource: vi.fn(),
} as unknown as MapLibreMap;

describe("Population view", () => {
  it("lists the layers and changes the one the project uses", async () => {
    const api = fakeApi([layer({})]);
    const onPrimaryChange = vi.fn();
    renderWithJobs(<PopulationPanel map={noMap} api={api} editable onPrimaryChange={onPrimaryChange} />);
    const select = await screen.findByRole("combobox", { name: "Population used by the project" });
    expect(screen.getAllByText(/Census 2022/).length).toBeGreaterThan(0);
    fireEvent.change(select, { target: { value: "a" } });
    await waitFor(() => expect(api.setPrimary).toHaveBeenCalledWith("a"));
    await waitFor(() => expect(onPrimaryChange).toHaveBeenCalled());
  });

  it("warns when the project area is too large to import", async () => {
    renderWithJobs(
      <PopulationPanel map={noMap} api={fakeApi([])} editable onPrimaryChange={() => undefined} />,
    );
    expect(await screen.findByText(/Imports cover at most/)).toBeTruthy();
  });
  it("shows the import it started: its progress in the console, then what it brought under the button", async () => {
    const importing = layer({
      id: "wp",
      name: "WorldPop 2026",
      source: "worldpop",
      kind: "grid",
      status: "importing",
      progress: { step: "download", receivedBytes: 50e6, totalBytes: 100e6 },
    });
    const api = fakeApi([importing]);
    const small = { ...(await api.overview()), areaKm2: 90 };
    api.overview = vi.fn(async () => small);
    (api.startImport as ReturnType<typeof vi.fn>).mockResolvedValue(importing);
    renderWithJobs(<PopulationPanel map={noMap} api={api} editable onPrimaryChange={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    const import_ = await screen.findByRole("region", { name: "Import population" });
    // Half downloaded, step 1 of 2 (download, then storing the cells): a quarter of the whole import.
    const bar = await screen.findByRole("progressbar", { name: "WorldPop 2026" });
    expect(bar.getAttribute("aria-valuenow")).toBe("25");

    // When it is done, the same place says what came in.
    api.overview = vi.fn(async () => ({
      ...small,
      layers: [
        { ...importing, status: "ready" as const, progress: null, peopleTotal: 1424741, featureCount: 13396 },
      ],
    }));
    fireEvent.click(within(import_).getByRole("button", { name: "Import" }));
    expect(await within(import_).findByText(/1,424,741 people in 13,396/)).toBeTruthy();
    expect(within(import_).queryByRole("progressbar")).toBeNull();
  });

  it("imports the map view in a project without an area yet, and says so", async () => {
    const api = fakeApi([]);
    const none = { ...(await api.overview()), area: null, areaKm2: null };
    api.overview = vi.fn(async () => none);
    (api.startImport as ReturnType<typeof vi.fn>).mockResolvedValue(layer({ id: "wp", status: "importing" }));
    const viewed = {
      ...noMap,
      getBounds: () => ({
        getWest: () => 36.234,
        getSouth: () => 33.456,
        getEast: () => 36.4,
        getNorth: () => 33.6,
      }),
    } as unknown as MapLibreMap;
    renderWithJobs(<PopulationPanel map={viewed} api={api} editable onPrimaryChange={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    const import_ = await screen.findByRole("region", { name: "Import population" });
    expect(within(import_).getByText("No project area yet: the import covers the map you see.")).toBeTruthy();
    fireEvent.click(within(import_).getByRole("button", { name: "Import" }));
    await waitFor(() =>
      expect(api.startImport).toHaveBeenCalledWith(
        expect.objectContaining({ view: [36.24, 33.46, 36.4, 33.6] }),
      ),
    );
    // Without a map to take the view from, the import waits for an area.
    cleanup();
    renderWithJobs(<PopulationPanel map={noMap} api={api} editable onPrimaryChange={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    const off = await screen.findByRole("region", { name: "Import population" });
    expect(within(off).getByText(/No project area yet. Draw it/)).toBeTruthy();
    expect((within(off).getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts a failed import again with Try again, and offers it only for WorldPop and GHSL imports", async () => {
    const failed = layer({
      id: "wp",
      name: "WorldPop 2026",
      source: "worldpop",
      kind: "grid",
      status: "failed",
      error: "OpenStreetMap's Overpass service did not answer within 40 s.",
    });
    const api = fakeApi([failed]);
    (api.retry as ReturnType<typeof vi.fn>).mockResolvedValue({ ...failed, status: "importing" });
    renderWithJobs(<PopulationPanel map={noMap} api={api} editable onPrimaryChange={() => undefined} />);
    const card = await screen.findByRole("article", { name: "WorldPop 2026" });
    expect(within(card).getByRole("alert").textContent).toMatch(/did not answer within 40 s/);
    fireEvent.click(within(card).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.retry).toHaveBeenCalledWith("wp"));
    cleanup();
    renderWithJobs(
      <PopulationPanel
        map={noMap}
        api={fakeApi([{ ...failed, source: "upload" }])}
        editable
        onPrimaryChange={() => undefined}
      />,
    );
    await screen.findByRole("article", { name: "WorldPop 2026" });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
