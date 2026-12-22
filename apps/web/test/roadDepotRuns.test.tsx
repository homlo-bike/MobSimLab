import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LineCard } from "../src/features/road-sim/RoadResults";
import type { RoadLineResult } from "../src/features/road-sim/types";
import { renderWithJobs } from "./withJobs";

afterEach(cleanup);

const LINE: RoadLineResult = {
  index: 0,
  name: "Bus 1",
  mode: "bus",
  color: "#123456",
  energy: "battery",
  problem: null,
  notes: [],
  vehicles: 2,
  cycle_s: 1800,
  circuit_m: 9000,
  trips: 6,
  trips_run: 6,
};

describe("a line's depot runs in the road results", () => {
  it("shows the depot runs as driven next to the drawn ones, and the reroutes", () => {
    renderWithJobs(
      <LineCard
        line={{
          ...LINE,
          depot_runs: { out_m: 630, out_drawn_m: 1612, in_m: 802, in_drawn_m: null, rerouted: 3 },
        }}
      />,
    );
    expect(screen.getByText("Depot run out").nextSibling?.textContent).toBe("0.6 km · drawn 1.6 km");
    expect(screen.getByText("Depot run back").nextSibling?.textContent).toMatch(/^0\.8\s?km$/);
    expect(screen.getByText("Rerouted in traffic").nextSibling?.textContent).toBe("3");
  });

  it("leaves them out without a depot, and the reroutes out when there were none", () => {
    renderWithJobs(<LineCard line={LINE} />);
    expect(screen.queryByText("Depot run out")).toBeNull();
    cleanup();
    renderWithJobs(
      <LineCard
        line={{
          ...LINE,
          depot_runs: { out_m: null, out_drawn_m: 900, in_m: null, in_drawn_m: 900, rerouted: 0 },
        }}
      />,
    );
    expect(screen.getByText("Depot run out").nextSibling?.textContent).toBe("–");
    expect(screen.queryByText("Rerouted in traffic")).toBeNull();
  });
});
