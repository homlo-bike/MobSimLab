/** The other train types of a service line (a mixed fleet): rows that keep their focus and their own numbers. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { OtherTrains } from "../src/features/railways/OtherTrains";
import { trainsFor } from "../src/features/railways/serviceLines";
import type { ModeParams, Network, RailView, ServiceLine, Track } from "../src/features/railways/types";

const station = (id: number, name: string) => ({
  id,
  name,
  x: id * 1000,
  y: 0,
  rotation_deg: 0,
  level: "street",
  side_platforms: 2,
  island_platforms: 0,
  platform_length_m: 400,
});
const at = (station: number) => ({ type: "station", station, end: 0, tracks: [] }) as Track["start"];
const metro = { gauge_mm: 1435, electrification: "third-rail-750v-dc" } as ModeParams;
const doc = {
  mode: "metro",
  stations: [station(1, "Kanawat"), station(2, "Qadam")],
  tracks: [{ id: 1, power: "auto", use: "running", start: at(1), end: at(2) } as Track],
  switches: [],
} as unknown as Network;
const view = { modes: { metro: { params: metro } }, params: metro, stations: [] } as unknown as RailView;
const trains = trainsFor("metro");

function Panel({ start }: { start: ServiceLine }) {
  const [l, setL] = useState(start);
  return (
    <OtherTrains
      doc={doc}
      view={view}
      line={l}
      set={(f) => setL(f)}
      trains={trains}
      report={null}
      designValues={null}
    />
  );
}

describe("OtherTrains", () => {
  afterEach(cleanup);
  const [main, a, b, c] = trains;
  const start = {
    id: "l1",
    stations: [1, 2],
    vehicle: main!.id,
    units: 1,
    other_vehicles: [
      { vehicle: a!.id, units: 1, trains: 2 },
      { vehicle: b!.id, units: 1, trains: 5 },
    ],
  } as ServiceLine;

  it("names each row by its type, and keeps focus on a type's select when it changes", () => {
    render(<Panel start={start} />);
    expect(screen.getByRole("group", { name: a!.name })).toBeTruthy();
    const select = screen.getByRole("combobox", { name: "Other train 1" });
    select.focus();
    fireEvent.change(select, { target: { value: c!.id } });
    expect(screen.getByRole("group", { name: c!.name })).toBeTruthy();
    // The same element, still focused: the row was not mounted again.
    expect(document.activeElement).toBe(select);
  });

  it("keeps the next row's own numbers when a row above is removed", () => {
    render(<Panel start={start} />);
    fireEvent.click(screen.getByRole("button", { name: `Remove ${a!.name}` }));
    const row = screen.getByRole("group", { name: b!.name });
    expect((row.querySelector("input") as HTMLInputElement).value).toBe("5");
  });
});
