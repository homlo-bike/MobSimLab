import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GeodataApi, GeodataStatus, ImportRun } from "../src/features/geodata/api";
import { MapDataPanel } from "../src/features/geodata/MapDataPanel";
import { dataProject, setDataProject, withProject } from "../src/geodata/projectData";
import { consoleText, withConsole } from "./console";
import { renderWithJobs } from "./withJobs";

afterEach(() => {
  cleanup();
  setDataProject(null);
});

const LIMITS = {
  overpassMaxKm2: 400,
  osmMaxAreaKm2: 20000,
  demMaxAreaKm2: 20000,
  maxPbfMb: 4000,
  demUploadMaxMb: 500,
};
const none = { current: null, latest: null };

function run(over: Partial<ImportRun> = {}): ImportRun {
  return {
    id: "run-1",
    kind: "osm",
    method: "overpass",
    status: "done",
    bbox: [7, 50, 7.1, 50.1],
    bufferKm: 2,
    options: {},
    progress: {},
    stats: { rows: { osm_way_road: 12, osm_way_rail: 1, osm_building: 30, osm_pt: 4 } },
    source: { dataTimestamp: "2026-11-15T08:00:00Z", via: "Overpass" },
    error: null,
    createdAt: "2026-11-16T10:00:00Z",
    startedAt: "2026-11-16T10:00:00Z",
    finishedAt: "2026-11-16T10:01:00Z",
    ...over,
  };
}

function status(over: Partial<GeodataStatus> = {}): GeodataStatus {
  return {
    canImport: true,
    area: {
      bbox: [7, 50, 7.1, 50.1],
      areaKm2: 80,
      polygons: [
        {
          id: "a1",
          name: "Trier",
          ring: [
            [7, 50],
            [7.1, 50],
            [7.1, 50.1],
            [7, 50],
          ],
        },
      ],
    },
    osm: none,
    dem: none,
    demUpload: none,
    suggestedMethod: "overpass",
    limits: LIMITS,
    ...over,
  };
}

function fakeApi(
  first: GeodataStatus,
  after: GeodataStatus = first,
): GeodataApi & Record<string, ReturnType<typeof vi.fn>> {
  let calls = 0;
  return {
    status: vi.fn(async () => (calls++ === 0 ? first : after)),
    regions: vi.fn(async () => [
      { id: "nordrhein-westfalen", name: "Nordrhein-Westfalen", parent: "germany", bboxKm2: 40000 },
      { id: "luxembourg", name: "Luxembourg", parent: "europe", bboxKm2: 3000 },
    ]),
    startOsm: vi.fn(async () => run({ status: "queued" })),
    uploadPbf: vi.fn(async () => run({ status: "queued", method: "upload" })),
    startDem: vi.fn(async () => run({ kind: "dem", method: "copernicus", status: "queued" })),
    cancel: vi.fn(async () => run({ status: "cancelled" })),
    uploadDem: vi.fn(async () => run({ kind: "dem_upload", method: "geotiff", status: "queued" })),
    remove: vi.fn(async () => undefined),
    check: vi.fn(async () => ({ complete: true, imports: [] })),
    fetchMissing: vi.fn(async () => run({ status: "queued" })),
  };
}

describe("map data requests", () => {
  it("add the open project and its import to tile URLs and terrain bodies", () => {
    expect(withProject("/api/street-network/tiles/14/1/2")).toBe("/api/street-network/tiles/14/1/2");
    setDataProject("p-1", "imp 1");
    expect(withProject("/api/street-network/tiles/14/1/2")).toBe(
      "/api/street-network/tiles/14/1/2?project=p-1&osm=imp%201",
    );
    expect(withProject("/api/street-network/water?bbox=1,2,3,4")).toBe(
      "/api/street-network/water?bbox=1,2,3,4&project=p-1&osm=imp%201",
    );
    expect(dataProject()).toBe("p-1");
    setDataProject(null, "imp 1");
    expect(withProject("/x")).toBe("/x");
  });
});

describe("terrain requests", () => {
  it("send the session's CSRF token", async () => {
    const { setCsrfToken } = await import("../src/session/csrf");
    const { fetchElevations } = await import("../src/terrain/terrain");
    setCsrfToken("tok-1");
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ elevationsM: [1], source: {} }), { status: 200 }),
    );
    await fetchElevations([[7.123, 50.456]], fetchImpl as unknown as typeof fetch);
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>)["X-CSRF-Token"]).toBe("tok-1");
    setCsrfToken(null);
  });

  it("are asked again after a gateway timeout (B085)", async () => {
    vi.useFakeTimers();
    try {
      const { fetchElevations } = await import("../src/terrain/terrain");
      let n = 0;
      const fetchImpl = vi.fn(async () =>
        ++n < 3
          ? new Response("{}", { status: 504 })
          : new Response(JSON.stringify({ elevationsM: [7], source: {} }), { status: 200 }),
      );
      const got = fetchElevations([[7.5, 50.5]], fetchImpl as unknown as typeof fetch);
      await vi.runAllTimersAsync();
      expect((await got).elevationsM).toEqual([7]);
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      // Refused by the rate limit (429): asked again after its Retry-After, for up to half a minute.
      let m = 0;
      const limited = vi.fn(async () =>
        ++m < 6
          ? new Response("{}", { status: 429, headers: { "Retry-After": "1" } })
          : new Response(JSON.stringify({ elevationsM: [8], source: {} }), { status: 200 }),
      );
      const again = fetchElevations([[7.7, 50.7]], limited as unknown as typeof fetch);
      await vi.runAllTimersAsync();
      expect((await again).elevationsM).toEqual([8]);
      expect(limited).toHaveBeenCalledTimes(6);
      // ... and then given up.
      const always = vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": "1" } }));
      const refused = fetchElevations([[7.8, 50.8]], always as unknown as typeof fetch);
      const caught = refused.catch((e: unknown) => e);
      await vi.runAllTimersAsync();
      expect(String(await caught)).toMatch(/429/);
      expect(always.mock.calls.length).toBeGreaterThanOrEqual(16);
      expect(always.mock.calls.length).toBeLessThanOrEqual(31);
      // A refusal is not asked again.
      const bad = vi.fn(async () => new Response("{}", { status: 400 }));
      await expect(fetchElevations([[7.6, 50.6]], bad as unknown as typeof fetch)).rejects.toThrow(/400/);
      expect(bad).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Map data panel", () => {
  it("asks for a drawing when the project has no area", async () => {
    renderWithJobs(<MapDataPanel api={fakeApi(status({ area: null }))} />);
    expect(await screen.findByText(/Draw the project area first/)).toBeTruthy();
  });

  it("shows the current import and reports it to the map tools", async () => {
    const onOsmImport = vi.fn();
    renderWithJobs(
      <MapDataPanel
        api={fakeApi(status({ osm: { current: run(), latest: run(), coversDrawing: false } }))}

        onOsmImport={onOsmImport}
      />,
    );
    expect(await screen.findByText(/12 roads, 1 railways, 30 buildings, 4 stops/)).toBeTruthy();
    expect(screen.getByText(/reaches outside the imported area/)).toBeTruthy();
    expect(onOsmImport).toHaveBeenCalledWith("run-1");
  });

  it("says where the imported data has main roads only in the full-detail area (O87)", async () => {
    const tiles = [0, 1, 2, 3, 4, 5].map((i) => `${36.35 + i * 0.022},33.46,${36.372 + i * 0.022},33.48`);
    const only = run({ stats: { rows: { osm_way_road: 7 }, mainRoadsOnly: tiles } });
    render(
      <MapDataPanel api={fakeApi(status({ osm: { current: only, latest: only, coversDrawing: true } }))} />,
    );
    expect(
      await screen.findByText(
        "In 6 parts of the full-detail area the imported map data has main roads only: " +
          "36.350,33.460,36.372,33.480; 36.372,33.460,36.394,33.480; 36.394,33.460,36.416,33.480; " +
          "36.416,33.460,36.438,33.480; 36.438,33.460,36.460,33.480 …. Import a fuller file there.",
      ),
    ).toBeTruthy();
  });

  it("starts an Overpass import with planned roads and follows it", async () => {
    const api = fakeApi(
      status(),
      status({ osm: { current: null, latest: run({ status: "running", progress: { step: "extract" } }) } }),
    );
    renderWithJobs(<MapDataPanel api={api} />);
    await screen.findAllByRole("button", { name: "Import" });
    fireEvent.click(screen.getByLabelText(/Keep planned roads/));
    fireEvent.click(screen.getAllByRole("button", { name: "Import" })[0]!);
    await waitFor(() => expect(api.startOsm).toHaveBeenCalledWith({ method: "overpass", planned: true }));
    expect(await screen.findByText("Cutting out the project area…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("run-1"));
    // It answers at once: the bar says it is stopping, and Cancel is not offered twice.
    expect(screen.getByText("Stopping…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("keeps the reason a refused import gave, also while another import is followed", async () => {
    // The elevation import runs, so the status is read again every two seconds.
    const busy = status({
      area: { ...status().area!, areaKm2: 26000 },
      suggestedMethod: "geofabrik",
      dem: { current: null, latest: run({ id: "run-2", kind: "dem", status: "running" }) },
    });
    const api = fakeApi(busy);
    vi.mocked(api.startOsm).mockRejectedValue(
      new Error("The project area is 26000 km², more than the 20000 km² an import accepts"),
    );
    render(withConsole(<MapDataPanel api={api} />));
    // Said before the planner presses, with what to do.
    expect((await screen.findAllByText(/Imports cover at most 20,000 km²/)).length).toBe(2);
    // Import stays disabled until Geofabrik's region list has arrived, so wait for it before pressing.
    const importButton = await screen.findByRole("button", { name: "Import" });
    await waitFor(() => expect((importButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(importButton);
    await waitFor(() => expect(consoleText()).toMatch(/more than the 20000 km² an import accepts/));
    const reads = vi.mocked(api.status).mock.calls.length;
    await waitFor(() => expect(vi.mocked(api.status).mock.calls.length).toBeGreaterThan(reads), {
      timeout: 4000,
    });
    expect(consoleText()).toMatch(/more than the 20000 km²/);
  });

  it("shows how far an import is with a progress bar", async () => {
    const api = fakeApi(
      status({
        osm: {
          current: null,
          latest: run({
            status: "running",
            method: "overpass",
            progress: { step: "download", done: 3, total: 12 },
          }),
        },
      }),
    );
    renderWithJobs(<MapDataPanel api={api} />);
    const bar = await screen.findByRole("progressbar", { name: "OpenStreetMap" });
    // Overpass: download, join, write; a quarter of the tiles are in, so a twelfth of the whole job.
    expect(screen.getByText("Step 1 of 3")).toBeTruthy();
    expect(bar.getAttribute("aria-valuenow")).toBe("8");
    expect(screen.getByText("Downloading 3 of 12…")).toBeTruthy();
  });

  it("names the Geofabrik regions an area too large for Overpass downloads", async () => {
    const api = fakeApi(
      status({
        area: { bbox: [6, 50, 8, 51], areaKm2: 15000, polygons: [] },
        suggestedMethod: "geofabrik",
      }),
    );
    renderWithJobs(<MapDataPanel api={api} />);
    expect(((await screen.findByRole("option", { name: /Overpass/ })) as HTMLOptionElement).disabled).toBe(
      true,
    );
    // One download per country the polygons reach; the planner does not pick.
    expect(await screen.findByText("Nordrhein-Westfalen, Luxembourg")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Import" })[0]!);
    await waitFor(() => expect(api.startOsm).toHaveBeenCalledWith({ method: "geofabrik", planned: false }));
  });

  it("offers Overpass for polygons each within its limit, however large they are together", async () => {
    // Corridors across a country: 900 km² together, none larger than 300 km² (Overpass: up to 400 km² each).
    const api = fakeApi(
      status({
        area: { bbox: [6, 50, 8, 51], areaKm2: 900, largestKm2: 300, polygons: [] },
        suggestedMethod: "overpass",
      }),
    );
    renderWithJobs(<MapDataPanel api={api} />);
    expect(((await screen.findByRole("option", { name: /Overpass/ })) as HTMLOptionElement).disabled).toBe(
      false,
    );
    expect(screen.queryByText(/more than Overpass is used for/)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Import" })[0]!);
    await waitFor(() => expect(api.startOsm).toHaveBeenCalledWith({ method: "overpass", planned: false }));
  });

  it("says Geofabrik cannot be reached instead of that no region holds the area", async () => {
    const api = fakeApi(
      status({
        area: { bbox: [6, 50, 8, 51], areaKm2: 15000, polygons: [] },
        suggestedMethod: "geofabrik",
      }),
    );
    api.regions = vi.fn(async () => {
      throw new Error("Geofabrik is unreachable: connect ETIMEDOUT");
    });
    render(withConsole(<MapDataPanel api={api} />));
    await waitFor(() => expect(consoleText()).toMatch(/Geofabrik is unreachable/));
    expect(screen.queryByText("No Geofabrik region holds the whole area.")).toBeNull();
    // The method no longer stays on Geofabrik: the area is too large for Overpass, so it is the file upload.
    expect((screen.getByLabelText("Get the data from") as HTMLSelectElement).value).toBe("upload");
  });

  it("says why the automatic import at project creation failed, next to Not imported yet", async () => {
    // Damascus test: the panel said only "Not imported yet."; the reason was in the API's latest import.
    const failed = run({
      method: "geofabrik",
      status: "failed",
      stats: {},
      source: {},
      error: "download.geofabrik.de: Geofabrik is unreachable: fetch failed.",
    });
    const api = fakeApi(
      status({
        area: { bbox: [36, 33.3, 36.6, 33.7], areaKm2: 1127, polygons: [] },
        osm: { current: null, latest: failed },
        suggestedMethod: "geofabrik",
      }),
    );
    render(withConsole(<MapDataPanel api={api} />));
    await waitFor(() =>
      expect(consoleText()).toMatch(
        "The last import failed: download.geofabrik.de: Geofabrik is unreachable: fetch failed.",
      ),
    );
    expect(screen.getAllByText("Not imported yet.").length).toBeGreaterThan(0);
  });

  it("stops looking up regions and says why when the planner picks Geofabrik and it cannot be reached", async () => {
    const api = fakeApi(status());
    api.regions = vi.fn(async () => {
      throw new Error("Geofabrik (download.geofabrik.de) cannot be reached from this server (ECONNREFUSED).");
    });
    render(withConsole(<MapDataPanel api={api} />));
    fireEvent.change(await screen.findByLabelText("Get the data from"), { target: { value: "geofabrik" } });
    await waitFor(() => expect(consoleText()).toMatch(/cannot be reached from this server \(ECONNREFUSED\)/));
    expect(screen.queryByText("Looking up regions…")).toBeNull();
    expect(screen.queryByText("No Geofabrik region holds the whole area.")).toBeNull();
    expect((screen.getAllByRole("button", { name: "Import" })[0] as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts the elevation import and hides imports from viewers", async () => {
    const api = fakeApi(status());
    renderWithJobs(<MapDataPanel api={api} />);
    await screen.findAllByRole("button", { name: "Import" });
    const buttons = screen.getAllByRole("button", { name: "Import" });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(api.startDem).toHaveBeenCalled());
    cleanup();
    renderWithJobs(<MapDataPanel api={fakeApi(status({ canImport: false }))} />);
    expect(await screen.findByText("Owners and Editors can import data.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });

  it("has no buffer to set", async () => {
    renderWithJobs(<MapDataPanel api={fakeApi(status())} />);
    await screen.findAllByRole("button", { name: "Import" });
    expect(screen.queryByLabelText("Buffer (km)")).toBeNull();
  });

  it("uploads the planner's own elevation grid with its source, and removes it", async () => {
    const own = run({
      id: "own-1",
      kind: "dem_upload",
      method: "geotiff",
      source: {
        name: "City LiDAR",
        licence: "CC BY 4.0",
        verticalAccuracyM: 0.15,
        resolutionM: 1,
        crs: "EPSG:25832",
      },
      stats: { notes: ["The file has 2 bands; the first was read."] },
    });
    const api = fakeApi(status(), status({ demUpload: { current: own, latest: own } }));
    renderWithJobs(<MapDataPanel api={api} />);
    await screen.findAllByRole("button", { name: "Import" });
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "City LiDAR" } });
    fireEvent.change(screen.getByLabelText("Vertical accuracy (m)"), { target: { value: "0.15" } });
    const file = new File([new Uint8Array([73, 73, 42, 0])], "lidar.tif", { type: "image/tiff" });
    fireEvent.change(screen.getByLabelText(/Choose a GeoTIFF file/), { target: { files: [file] } });
    await waitFor(() =>
      expect(api.uploadDem).toHaveBeenCalledWith(file, {
        crs: "",
        source: "City LiDAR",
        licence: "",
        accuracy: 0.15,
      }),
    );
    expect(await screen.findByText(/1 m grid, EPSG:25832 · heights within ±0.15 m · CC BY 4.0/)).toBeTruthy();
    expect(screen.getByText("The file has 2 bands; the first was read.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("own-1"));
  });

  it("says an import is incomplete, checks the data and fetches what is missing", async () => {
    const partial = run({
      stats: {
        rows: { osm_way_road: 12 },
        pieces: 9,
        missing: [{ piece: "overpass_tile", name: "7.00000,50.00000,7.04000,50.02700" }],
      },
    });
    const api = fakeApi(status({ osm: { current: partial, latest: partial } }));
    vi.mocked(api.check).mockResolvedValueOnce({
      complete: false,
      imports: [
        {
          kind: "osm",
          importId: "run-1",
          pieces: 9,
          problems: [
            { problem: "missing", piece: "overpass_tile", name: "7.00000,50.00000,7.04000,50.02700" },
            { problem: "file_damaged" },
          ],
        },
      ],
    });
    render(<MapDataPanel api={api} />);
    expect(await screen.findByText("Incomplete: 1 of 9 pieces missing.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check data" }));
    expect(
      await screen.findByText(
        "2 pieces are missing or damaged: Overpass tile 7.00000,50.00000,7.04000,50.02700; The kept map file is damaged.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fetch missing" }));
    await waitFor(() => expect(api.fetchMissing).toHaveBeenCalledWith("osm"));
    // After it, a check finds everything there.
    fireEvent.click(screen.getByRole("button", { name: "Check data" }));
    expect(await screen.findByText("All downloaded data is complete.")).toBeTruthy();
  });
});
