import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GeodataApi, GeodataStatus } from "../src/features/geodata/api";
import { ImportsWatcher } from "../src/features/geodata/ImportsWatcher";
import type { PopulationApi, PopulationLayer, PopulationOverview } from "../src/features/population/api";
import { JobLines, JobsProvider } from "../src/shell/jobs";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";
import type { FetchedClimate, MonthClimate } from "../src/workspace/climate";
import { ClimateKeeper } from "../src/workspace/ClimateKeeper";
import type { PreferencesDoc } from "../src/workspace/preferences";

afterEach(cleanup);

const idleGeo = {
  osm: { latest: null },
  dem: { latest: null },
  demUpload: { latest: null },
} as unknown as GeodataStatus;
const geodata = { status: () => Promise.resolve(idleGeo) } as unknown as GeodataApi;

const importing = {
  id: "l1",
  name: "WorldPop 2025",
  status: "importing",
  progress: { step: "download", receivedBytes: 20e6, totalBytes: 80e6 },
} as unknown as PopulationLayer;

describe("bar at the bottom of the project", () => {
  it("shows the population import the project area started, with how far its download is", async () => {
    const population = {
      overview: () => Promise.resolve({ layers: [importing] } as unknown as PopulationOverview),
    } as unknown as PopulationApi;
    render(
      <JobsProvider>
        <ImportsWatcher api={geodata} population={population} />
        <ol>
          <JobLines />
        </ol>
      </JobsProvider>,
    );
    const bar = await screen.findByRole("progressbar", { name: "WorldPop 2025" });
    // Step 1 of 2, a quarter downloaded.
    expect(bar.getAttribute("aria-valuenow")).toBe("13");
  });

  it("says in the message console when an import it saw running finishes or fails", async () => {
    const answers = [
      [importing, { ...importing, id: "l2", name: "Census 2020" }],
      [
        { ...importing, status: "ready" },
        { ...importing, id: "l2", name: "Census 2020", status: "failed", error: "no space left" },
      ],
    ];
    const population = {
      overview: () => Promise.resolve({ layers: answers.shift() ?? [] } as unknown as PopulationOverview),
    } as unknown as PopulationApi;
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <JobsProvider>
          <ImportsWatcher api={geodata} population={population} />
          <MessageConsole />
        </JobsProvider>
      </MessageConsoleProvider>,
    );
    const log = screen.getByRole("log");
    await waitFor(() => expect(log.textContent).toContain("Census 2020 failed: no space left"), {
      timeout: 4000,
    });
    expect(log.textContent).toContain("WorldPop 2025 finished.");
  });

  it("keeps a failed population import in the console, also one it never saw running, with Try again", async () => {
    // Syria test: the import the project area started failed before the page was opened.
    const failed = {
      ...importing,
      source: "worldpop",
      status: "failed",
      error: "OpenStreetMap's Overpass service did not answer within 40 s.",
    } as unknown as PopulationLayer;
    let layers = [failed];
    const retry = vi.fn(async (id: string) => {
      layers = [{ ...importing, id }];
      return layers[0]!;
    });
    const population = {
      overview: () => Promise.resolve({ layers } as unknown as PopulationOverview),
      retry,
    } as unknown as PopulationApi;
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <JobsProvider>
          <ImportsWatcher api={geodata} population={population} editable />
          <MessageConsole />
          <ol>
            <JobLines />
          </ol>
        </JobsProvider>
      </MessageConsoleProvider>,
    );
    const log = screen.getByRole("log");
    await waitFor(() =>
      expect(log.textContent).toContain(
        "WorldPop 2025 failed: OpenStreetMap's Overpass service did not answer",
      ),
    );
    fireEvent.click(within(log).getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledWith("l1");
    // Followed again in the bottom bar, and the notice goes.
    expect((await screen.findAllByRole("progressbar", { name: "WorldPop 2025" })).length).toBeGreaterThan(0);
    await waitFor(() => expect(within(log).queryByRole("button", { name: "Try again" })).toBeNull());
  });

  it("offers no Try again to a reader", async () => {
    const failed = { ...importing, source: "worldpop", status: "failed", error: "busy" };
    const population = {
      overview: () => Promise.resolve({ layers: [failed] } as unknown as PopulationOverview),
    } as unknown as PopulationApi;
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <JobsProvider>
          <ImportsWatcher api={geodata} population={population} />
          <MessageConsole />
        </JobsProvider>
      </MessageConsoleProvider>,
    );
    const log = screen.getByRole("log");
    await waitFor(() => expect(log.textContent).toContain("WorldPop 2025 failed: busy"));
    expect(within(log).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows the climate while it is fetched, then keeps it in the project", async () => {
    const mild: MonthClimate = { mean_c: 12, max_c: 17, min_c: 7, max_sd_c: 3, min_sd_c: 3 };
    const got: FetchedClimate = {
      lat: 52.5,
      lon: 13.4,
      from_year: 1991,
      to_year: 2020,
      months: Array(12).fill(mild),
    };
    let answer: (c: FetchedClimate) => void = () => {};
    const fetcher = vi.fn(() => new Promise<FetchedClimate>((r) => (answer = r)));
    const onPreferences = vi.fn<(d: PreferencesDoc) => void>();
    render(
      <JobsProvider>
        <ClimateKeeper
          place={[13.4, 52.5]}
          bbox={[13.08, 52.33, 13.76, 52.68]}
          preferences={null}
          onPreferences={onPreferences}
          fetcher={fetcher}
        />
        <ol>
          <JobLines />
        </ol>
      </JobsProvider>,
    );
    expect(await screen.findByRole("progressbar", { name: "Climate" })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledWith(52.5, 13.4);
    answer(got);
    await waitFor(() => expect(screen.queryByRole("progressbar", { name: "Climate" })).toBeNull());
    expect(onPreferences.mock.calls[0]![0].climate?.fetched?.months).toHaveLength(12);
  });

  it("does not fetch the climate for a reader, who cannot keep it", () => {
    const fetcher = vi.fn(() => new Promise<FetchedClimate>(() => {}));
    render(
      <JobsProvider>
        <ClimateKeeper place={[13.4, 52.5]} bbox={null} preferences={null} fetcher={fetcher} />
      </JobsProvider>,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});
