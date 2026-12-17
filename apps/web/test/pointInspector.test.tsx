import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { PointInspector } from "../src/features/railways/PointInspector";
import type { RailPanelActions, RailPanelProps } from "../src/features/railways/railPanelTypes";
import type { Network, RailView } from "../src/features/railways/types";

afterEach(cleanup);

/** A tunnel track with one corner point and two free ends. */
function setup(sel: RailPanelProps["sel"]) {
  const net = emptyNetwork("regional_rail", [36.3, 33.5]);
  const t = newTrack(
    net,
    { type: "free", x: -400, y: 0 },
    { tracks: 1, level: "underground", power: "auto", use: "running" },
  );
  const track = {
    ...t,
    points: [{ x: 0, y: 100, radius_m: null, transition_m: null }],
    end: { type: "free" as const, x: 400, y: 0 },
  };
  const doc: Network = { ...net, tracks: [track] };
  const setDoc = vi.fn();
  const select = vi.fn();
  const props = {
    doc,
    view: { tracks: [], stations: [], switches: [], issues: [] } as unknown as RailView,
    sel,
    actions: { setDoc, select } as unknown as RailPanelActions,
  } as unknown as RailPanelProps;
  render(<PointInspector {...props} t={track} />);
  return { setDoc, select, id: track.id };
}

describe("point inspector", () => {
  it("sets the level of a track's last point, so a tunnel can end at street level", () => {
    const { setDoc } = setup({ id: 1, end: "end" });
    expect(screen.getByText(/Last point/)).toBeTruthy();
    const group = screen.getByRole("radiogroup", { name: "Point level" });
    expect(group.querySelector('[aria-checked="true"]')!.textContent).toBe("−1");
    fireEvent.click(screen.getByRole("radio", { name: "Street" }));
    const end = (setDoc.mock.calls[0]![0] as Network).tracks[0]!.end;
    expect(end).toMatchObject({ type: "free", x: 400, y: 0, level: "street" });
  });

  it("shows a corner point's own settings and goes back to the track", () => {
    const { setDoc, select, id } = setup({ id: 1, pi: 0 });
    expect(screen.getByText(/Point 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "+1" }));
    expect((setDoc.mock.calls[0]![0] as Network).tracks[0]!.points[0]!.level).toBe("elevated");
    fireEvent.click(screen.getByRole("button", { name: "Back to the track" }));
    expect(select).toHaveBeenCalledWith({ id });
  });
});
