import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { LineState } from "../src/features/capacity/CapacityResults";
import { NotRunChecks } from "../src/features/capacity/NotRunChecks";
import { type CheckGroup, ChecksProvider, useCheckGroups } from "../src/shell/checks";

const line = (name: string, unplaced: number, trips?: number) =>
  ({
    info: { id: name, name },
    planned: { unplaced, ...(trips === undefined ? {} : { trips }) },
    sweep: [],
    sweeping: false,
  }) as unknown as LineState;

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
      { severity: "error", text: "S1: 9 of 23 planned trips could not run. The line's report says why." },
      // A run saved before the trips that ran were counted.
      { severity: "error", text: "T9: 2 trips do not fit" },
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
