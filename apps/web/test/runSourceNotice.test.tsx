import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RunSourceNotice } from "../src/projects/CalcProgress";

afterEach(cleanup);

describe("where the Tables tab's ridership comes from", () => {
  it("names the full simulation it comes from", () => {
    const { container } = render(
      <RunSourceNotice scenario="2030" run={{ finishedAt: "2026-12-28T06:00:00Z" }} />,
    );
    expect(container.querySelector("[data-run-source='run']")?.textContent).toMatch(
      /^Scenario: 2030 · Ridership from the full simulation of /,
    );
  });
  it("says when the simulation read is not the scenario's newest", () => {
    const { container } = render(
      <RunSourceNotice scenario="2030" run={{ finishedAt: "2026-12-20T06:00:00Z", chosen: true }} />,
    );
    expect(container.querySelector("[data-run-source='run']")?.textContent).toMatch(/\(not the newest\)\.$/);
  });
  it("says when the scenario has none yet, and opens Sim Lab", () => {
    const onRun = vi.fn();
    render(<RunSourceNotice scenario="2030" run={null} onRun={onRun} />);
    expect(screen.getByRole("status").textContent).toContain("No full simulation of 2030 yet");
    fireEvent.click(screen.getByRole("button", { name: "Open Sim Lab" }));
    expect(onRun).toHaveBeenCalledTimes(1);
  });
  it("offers no Run to people who may not run, and shows nothing while the run's riders load", () => {
    render(<RunSourceNotice scenario="2030" run={null} />);
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    const again = render(<RunSourceNotice scenario="2030" run={null} loading />);
    expect(again.container.textContent).toBe("");
  });
});
