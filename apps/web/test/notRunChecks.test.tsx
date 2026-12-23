import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type LineState, RunResults } from "../src/features/capacity/CapacityResults";
import type { CapacityRun as Run, Point } from "../src/features/capacity/types";
import { NotRunChecks } from "../src/features/capacity/NotRunChecks";
import { type CheckGroup, ChecksProvider, useCheckGroups } from "../src/shell/checks";

const line = (name: string, unplaced: number, trips?: number) =>
  ({
    info: { id: name, name },
    planned: { unplaced, ...(trips === undefined ? {} : { trips }) },
    sweep: [],
    sweeping: false,
  }) as unknown as LineState;

afterEach(cleanup);

const point = (over: Partial<Point> = {}): Point => ({
  headway_s: 300,
  per_hour: 12,
  unplaced: 0,
  consumption: 0.72,
  terminal: "Westpark",
  terminal_share: 0.85,
  bottleneck: "wp1#0",
  bottleneck_share: 0.85,
  theoretical_per_hour: 14.1,
  limit_per_hour: 12,
  punctuality: 1,
  max_delay_s: 0,
  knock_on_s: 4,
  disturbed_punctuality: 0.98,
  residual_delay_s: 0,
  stable: true,
  problems: [],
  verdict: "not_enough_capacity",
  ...over,
});

const run = (p: Point): Run =>
  ({
    params: { from_s: 7 * 3600, to_s: 9 * 3600, occupancy_limit_share: 0.85 },
    verdict: p.verdict,
    lines: [],
    fleet: { trips: 66, vehicles: 4, peak_out: 4, reserve: 1, routes_locked: 602 },
    issues: [],
  }) as unknown as Run;

const card = (name: string, p: Point): LineState => ({
  info: { id: name, name } as LineState["info"],
  planned: p,
  sweep: [],
  sweeping: false,
});

describe("a line card of a system test with trips left out", () => {
  it("says once which trips ran, under On time and Delays (retest, 14 Dec)", () => {
    const p = point({ unplaced: 33, trips: 7 });
    let groups: CheckGroup[] = [];
    const Read = () => {
      groups = useCheckGroups();
      return null;
    };
    render(
      <ChecksProvider>
        <RunResults
          run={run(p)}
          lines={[card("T2", p), card("T1", point({ unplaced: 40, trips: 0 }))]}
          notes={[]}
          loads={{}}
        />
        <Read />
      </ChecksProvider>,
    );
    const t2 = screen.getByRole("article", { name: "Line T2" });
    expect(within(t2).getAllByText("Ran 7 of 40, 18 %, 33 out")).toHaveLength(1);
    const t1 = screen.getByRole("article", { name: "Line T1" });
    expect(within(t1).getAllByText("40 planned, none ran")).toHaveLength(1);
    expect(groups.find((g) => g.source === "system-test")?.items.map((i) => i.severity)).toEqual([
      "error",
      "error",
    ]);
  });
});

describe("trips of a system test that could not run", () => {
  it("are errors in Checks, one per line, until a run shown has none", () => {
    let groups: CheckGroup[] = [];
    const Read = () => {
      groups = useCheckGroups();
      return null;
    };
    const lines = [line("S1", 9, 14), line("R1", 0, 6), line("T9", 2)];
    const { rerender } = render(
      <ChecksProvider>
        <NotRunChecks lines={lines} />
        <Read />
      </ChecksProvider>,
    );
    const g = groups.find((x) => x.source === "system-test")!;
    expect(g.label).toBe("Test the system");
    expect(g.items).toEqual([
      {
        severity: "error",
        text: "S1: 9 of 23 planned trips could not run. The line's report says why.",
        serviceLine: "S1",
        tripsLost: 9,
      },
      // A run saved before the trips that ran were counted.
      { severity: "error", text: "T9: 2 trips don't fit", serviceLine: "T9", tripsLost: 2 },
    ]);
    rerender(
      <ChecksProvider>
        <NotRunChecks lines={[line("S1", 0, 23)]} />
        <Read />
      </ChecksProvider>,
    );
    expect(groups.find((x) => x.source === "system-test")?.items ?? []).toEqual([]);
  });
});

describe("capacity used over 100 % on a line card", () => {
  it("says what over 100 % means, and nothing at or under it (Damascus T3, 126 %)", () => {
    const over = point({ consumption: 1.26, terminal_share: 0.6, theoretical_per_hour: 6.3, trips: 34 });
    const under = point({ consumption: 0.72, terminal_share: 0.85, verdict: "works" });
    render(
      <ChecksProvider>
        <RunResults run={run(over)} lines={[card("T3", over), card("T1", under)]} notes={[]} loads={{}} />
      </ChecksProvider>,
    );
    const t3 = screen.getByRole("article", { name: "Line T3" });
    expect(within(t3).getByText("126 %")).toBeTruthy();
    expect(
      within(t3).getByText(
        "Over 100 %: the planned trains need more track time than the line has in an hour.",
      ),
    ).toBeTruthy();
    const t1 = screen.getByRole("article", { name: "Line T1" });
    expect(within(t1).queryByText(/Over 100 %/)).toBeNull();
  });
});
