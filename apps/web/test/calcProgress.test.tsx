import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { limitMapData } from "../src/geodata/mapRequests";
import {
  CalcJob,
  CalcProgressBar,
  calcTimeKey,
  NotCalculatedNotice,
  secondsLeft,
} from "../src/projects/CalcProgress";
import { cancelCalculations, forgetCalcProgress, trackStep } from "../src/projects/calcProgress";
import { forgetAnswers, recallAnswer, rememberAnswer } from "../src/projects/keptAnswers";
import { JobLines, JobsProvider } from "../src/shell/jobs";
import { FRIDAY_SATURDAY } from "../src/workspace/calendar";
import { WeekendContext } from "../src/workspace/dayTypeLabel";

/** Work that ends when told. */
function work() {
  let end!: () => void;
  const p = new Promise<void>((r) => (end = r));
  return { p, end };
}
/** The progress bar as in a tab, and the project's bottom bar as on any tab. */
function Page({ onCancel, tab = true }: { onCancel?: () => void; tab?: boolean }) {
  return (
    <>
      <CalcJob projectId="p1" />
      {tab && <CalcProgressBar projectId="p1" onCancel={onCancel} />}
      <ol>
        <JobLines />
      </ol>
    </>
  );
}
const page = (props: Parameters<typeof Page>[0] = {}) =>
  render(
    <JobsProvider>
      <Page {...props} />
    </JobsProvider>,
  );
const flush = () => act(async () => void (await Promise.resolve()));

afterEach(() => {
  cleanup();
  forgetCalcProgress();
  forgetAnswers();
  vi.useRealTimers();
});

describe("the progress of the tabs' calculations", () => {
  it("counts the steps of a run, names those under way, and counts the same work once", async () => {
    const build = work();
    const sat = work();
    page();
    act(() => {
      void trackStep("results.step.railway", build.p);
      // Asked for by a second tab: still one step.
      void trackStep("results.step.railway", build.p);
      void trackStep("results.step.timetable", sat.p, { day: "saturday" });
    });
    const bar = document.querySelector("[data-testid=console-job]")!;
    expect(bar.textContent).toContain("Building the railway · Planning the timetable: Saturday");
    expect(bar.textContent).toContain("Step 1 of 2");
    build.end();
    await flush();
    expect(bar.textContent).toContain("Step 2 of 2");
    expect(bar.textContent).not.toContain("Building the railway");
    sat.end();
    await flush();
    expect(document.querySelector("[data-testid=console-job]")).toBeNull();
  });

  it("names the day types by the project's weekend (B068)", () => {
    render(
      <WeekendContext.Provider value={FRIDAY_SATURDAY}>
        <JobsProvider>
          <Page />
        </JobsProvider>
      </WeekendContext.Provider>,
    );
    act(() => {
      void trackStep("results.step.timetable", work().p, { day: "sunday" });
    });
    expect(document.querySelector("[data-testid=console-job]")!.textContent).toContain(
      "Planning the timetable: Friday",
    );
  });

  it("shows in the message console on any tab, says Done, and remembers how long it took", async () => {
    vi.useFakeTimers();
    const build = work();
    page({ tab: false });
    act(() => void trackStep("results.step.railway", build.p));
    // A calculation that takes a moment only shows nothing.
    expect(screen.queryByRole("progressbar")).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    expect(document.querySelector("[data-testid=console-job]")!.textContent).toContain(
      "Calculating · Building the railway",
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(40_000)));
    build.end();
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(document.querySelector("[data-testid=console-job]")!.textContent).toContain("Calculating · Done");
    expect(Number(recallAnswer(calcTimeKey("p1")))).toBeGreaterThanOrEqual(40_000);
    await act(async () => void (await vi.advanceTimersByTimeAsync(7_000)));
    expect(document.querySelector("[data-testid=console-job]")).toBeNull();
  });

  it("says about how long is left, from the project's last calculation", async () => {
    expect(secondsLeft(null, 1_000, 2_000)).toBeNull();
    expect(secondsLeft(60_000, 1_000, 18_000)).toBe(45);
    expect(secondsLeft(600_000, 0, 0)).toBeNull();
    expect(secondsLeft(600_000, 1_000, 61_000)).toBe(540);
    // Longer than last time: no estimate.
    expect(secondsLeft(60_000, 1_000, 90_000)).toBeNull();
    rememberAnswer(calcTimeKey("p1"), "60000");
    const build = work();
    page();
    act(() => void trackStep("results.step.railway", build.p));
    expect(document.querySelector("[data-testid=console-job]")!.textContent).toContain("about 60 s left");
  });

  it("stops what can be stopped on Cancel, and does not remember a cancelled run's time", async () => {
    const build = work();
    const stop = vi.fn();
    const onCancel = vi.fn(() => cancelCalculations());
    page({ onCancel });
    act(() => void trackStep("results.step.railway", build.p, undefined, stop));
    act(() => screen.getByRole("button", { name: "Cancel" }).click());
    expect(onCancel).toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-testid=console-job]")).toBeNull();
    build.end();
    await flush();
    expect(recallAnswer(calcTimeKey("p1"))).toBeUndefined();
  });

  it("says when it is waiting for map data", async () => {
    vi.useFakeTimers();
    const build = work();
    const tile = work();
    page();
    act(() => {
      void trackStep("results.step.railway", build.p);
      void limitMapData(() => tile.p);
    });
    const text = () => document.querySelector("[data-testid=console-job]")!.textContent;
    expect(text()).not.toContain("Waiting for map data");
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_500)));
    expect(text()).toContain("Waiting for map data from OpenStreetMap");
    tile.end();
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(text()).not.toContain("Waiting for map data");
  });

  it("says nothing was worked out from the railway yet, with the way to Sim Lab for those who may run", () => {
    const onOpen = vi.fn();
    const shown = render(<NotCalculatedNotice onOpenSimLab={onOpen} />);
    expect(screen.getByRole("status").textContent).toMatch(
      /^Not calculated yet.*Run in Sim Lab to work it out/,
    );
    screen.getByRole("button", { name: "Open Sim Lab" }).click();
    expect(onOpen).toHaveBeenCalled();
    shown.rerender(<NotCalculatedNotice onOpenSimLab={null} />);
    expect(screen.getByRole("status").textContent).not.toMatch(/Run in Sim Lab/);
    expect(screen.queryByRole("button", { name: "Open Sim Lab" })).toBeNull();
  });
});
