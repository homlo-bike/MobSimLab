import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DemandResult } from "../src/features/demand/api";
import { FitSection } from "../src/features/fit/FitSection";

afterEach(cleanup);

/** A full simulation's demand result with one line and two stops; only what the report reads. */
const result = {
  totals: { trips: 1000, by_mode: { transit: 250, car: 500, walk: 200, cycle: 50 }, car_km: 7.5 },
  transit: {
    lines: [{ id: "rail:l1", name: "T1", mode: "tram", patterns: [{ boardings: { day: [300, 100] } }] }],
    stops: {
      s1: { name: "Central", boardings: 300, alightings: 280 },
      s2: { name: "Harbour", boardings: 100, alightings: 120 },
    },
  },
} as unknown as DemandResult;
const simulated = { finishedAt: "2026-12-28T06:00:00Z", result };

describe("the fit report in the Tables tab", () => {
  it("asks for a full simulation and for observations while there are none", () => {
    render(
      <FitSection simulated={null} demand={null} boardings={undefined} preferences={null} timetable={null} />,
    );
    expect(screen.getByText(/Run a full simulation with Ridership in Sim Lab/)).toBeTruthy();
    expect(screen.getByText(/Nothing observed yet/)).toBeTruthy();
    // Read-only, with nothing saved: nothing to remove.
    expect(screen.queryByRole("button", { name: "Remove counts" })).toBeNull();
  });

  it("compares the typed boardings and the observed counts with the run", () => {
    render(
      <FitSection
        simulated={simulated}
        demand={{ source: "auto", observed: { counts: [{ kind: "line", id: "T1", value: 420 }] } }}
        boardings={{ Central: 290, Nowhere: 50 }}
        preferences={null}
        timetable={null}
      />,
    );
    expect(screen.queryByText(/Nothing observed yet/)).toBeNull();
    const counts = screen.getByRole("rowheader", { name: "Observed counts" }).closest("tr")!;
    expect(counts.textContent).toContain("1 of 1");
    expect(counts.textContent).toContain("100%");
    const typed = screen.getByRole("rowheader", { name: "Typed boardings" }).closest("tr")!;
    expect(typed.textContent).toContain("1 of 2");
    expect(screen.getByText(/Each stop \(2\)/)).toBeTruthy();
    expect(screen.getByText("Not in run")).toBeTruthy();
    // A stop typed before but no longer in the network or the run can still be cleared.
    expect((screen.getByLabelText("Nowhere") as HTMLInputElement).value).toBe("50");
  });

  it("asks for no CSV, and can remove counts an agent imported", () => {
    const onDemand = vi.fn();
    const { container } = render(
      <FitSection
        simulated={simulated}
        demand={{
          source: "auto",
          observed: { meanCarKm: 8, counts: [{ kind: "stop", id: "Old", value: 1 }] },
        }}
        boardings={undefined}
        preferences={null}
        timetable={null}
        onDemand={onDemand}
        onBoardings={vi.fn()}
      />,
    );
    expect(container.querySelector("input[type=file]")).toBeNull();
    expect(screen.queryByText(/CSV/)).toBeNull();
    expect(screen.getByText(/calibrate to the boardings typed per stop/)).toBeTruthy();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove counts" }));
    expect(confirm.mock.calls[0]![0]).toContain("Remove all 1 imported counts?");
    expect(onDemand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove counts" }));
    expect(onDemand.mock.calls[0]![0].observed).toEqual({ meanCarKm: 8, counts: [] });
    confirm.mockRestore();
  });

  it("offers no Remove counts button without saved counts", () => {
    render(
      <FitSection
        simulated={simulated}
        demand={null}
        boardings={{}}
        preferences={null}
        timetable={null}
        onDemand={vi.fn()}
        onBoardings={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Remove counts" })).toBeNull();
  });

  it("saves boardings typed per stop", () => {
    const onBoardings = vi.fn();
    render(
      <FitSection
        simulated={simulated}
        demand={null}
        boardings={{}}
        preferences={null}
        timetable={null}
        onDemand={vi.fn()}
        onBoardings={onBoardings}
      />,
    );
    fireEvent.change(screen.getByLabelText("Harbour"), { target: { value: "120" } });
    expect(onBoardings).toHaveBeenCalledWith({ Harbour: 120 });
  });
});
