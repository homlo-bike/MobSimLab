import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseTrackIds, RailGuardSetting } from "../src/features/rail-guard/RailGuardSetting";
import type { AgentRailGuard, Project } from "../src/projects/api";

afterEach(cleanup);

const project = (myRole: Project["myRole"]) => ({ id: "p1", myRole }) as Project;
const rules: AgentRailGuard = { protectedTracks: [567, 1084], maxSwitchMoveM: 50, cooldownMin: 15 };

describe("guard rules for agents' railway saves (Project preferences)", () => {
  it("reads track ids typed with commas or spaces, and refuses anything else", () => {
    expect(parseTrackIds("1084, 567")).toEqual([1084, 567]);
    expect(parseTrackIds(" 1084 567;8 ")).toEqual([1084, 567, 8]);
    expect(parseTrackIds("")).toEqual([]);
    expect(parseTrackIds("1084, t12")).toBeNull();
    expect(parseTrackIds("1.5")).toBeNull();
  });

  it("shows the rules and lets an Owner change them, empty fields turning a rule off", async () => {
    const load = vi.fn(async () => rules);
    const save = vi.fn(async (_id: string, r: AgentRailGuard) => r);
    render(<RailGuardSetting project={project("owner")} load={load} save={save} />);
    const tracks = await screen.findByDisplayValue("567, 1084");
    expect(screen.getByDisplayValue("50")).toBeTruthy();
    fireEvent.change(tracks, { target: { value: "1084" } });
    fireEvent.change(screen.getByDisplayValue("15"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith("p1", {
        protectedTracks: [1084],
        maxSwitchMoveM: 50,
        cooldownMin: null,
      }),
    );
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("says what is wrong with the track ids instead of saving", async () => {
    const save = vi.fn();
    render(<RailGuardSetting project={project("owner")} load={async () => rules} save={save} />);
    fireEvent.change(await screen.findByDisplayValue("567, 1084"), { target: { value: "track 9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/whole numbers/);
    expect(save).not.toHaveBeenCalled();
  });

  it("shows an Editor the rules without letting them change them", async () => {
    render(<RailGuardSetting project={project("editor")} load={async () => rules} save={vi.fn()} />);
    expect(((await screen.findByDisplayValue("567, 1084")) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/Only the project's Owners/)).toBeTruthy();
  });
});
