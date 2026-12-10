import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OsmChangesSection } from "../src/features/railways/OsmChangesSection";
import type { Network, OsmChange } from "../src/features/railways/types";

const doc: Network = {
  origin: [7, 50.9],
  mode: "regional_rail",
  stations: [],
  tracks: [
    {
      id: 4,
      name: "Valley Line",
      start: { type: "free", x: 0, y: 0 },
      end: { type: "free", x: 1000, y: 0 },
      points: [],
      tracks: 1,
      level: "street",
      power: "auto",
      use: "running",
      bed: "auto",
      lead_start_m: 30,
      lead_end_m: 30,
      osm_ways: [10, 11],
    },
  ],
  switches: [],
};

const change: OsmChange = {
  track: 4,
  deleted: [11],
  geometry: [],
  tags: [10],
  split: [],
  neighbours: [20, 21],
  now: { status: "disused", maxspeed_kmh: null },
  seen: {
    marks: [
      [1, 2],
      [0, 0],
    ],
    neighbours: [20, 21],
  },
};

describe("the list of OSM changes under taken-over tracks", () => {
  it("is not shown without changes", () => {
    const { container } = render(
      <OsmChangesSection doc={doc} changes={[]} onSelect={vi.fn()} onChecked={vi.fn()} />,
    );
    expect(container.textContent).toBe("");
  });

  it("says what changed per track and lets the planner select it and mark it as checked", () => {
    const onSelect = vi.fn();
    const onChecked = vi.fn();
    render(<OsmChangesSection doc={doc} changes={[change]} onSelect={onSelect} onChecked={onChecked} />);
    const list = screen.getByTestId("osm-changes");
    expect(list.textContent).toContain("OSM ways deleted: 1");
    expect(list.textContent).toContain("OSM ways with changed tags: 1");
    expect(list.textContent).toContain("New OSM ways joining the track: 2");
    expect(list.textContent).toContain("Status in OSM now: Disused");
    expect(list.textContent).toContain("Speed limit in OSM now: not tagged");
    expect(list.textContent).not.toContain("reshaped");
    fireEvent.click(screen.getByText("Valley Line"));
    expect(onSelect).toHaveBeenCalledWith(4);
    fireEvent.click(screen.getByText("Checked"));
    expect(onChecked).toHaveBeenCalledWith([change], false);
    fireEvent.click(screen.getByText("Mark all as checked"));
    expect(onChecked).toHaveBeenLastCalledWith([change], true);
  });
});
