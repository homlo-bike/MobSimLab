import { describe, expect, it } from "vitest";
import { fleetChange } from "../src/server/fleetEdit";

const unit = (id: string, number: string) => ({ id, vehicle: "bus-12m", number, depot: null, year: null });
const saved = { vehicles: [], units: [unit("u1", "101"), unit("u2", "101"), unit("u3", "102")] };

/** An agent's fleet changes by id or fleet number (code review 21 Dec, D6). */
describe("agent fleet changes", () => {
  it("refuses a fleet number several vehicles share, naming their ids, and removes nothing", () => {
    expect(() => fleetChange(saved, [], { action: "remove_units", units: ["101"] })).toThrow(
      "more than one fleet vehicle has the number 101 (ids u1, u2)",
    );
    expect(() => fleetChange(saved, [], { action: "change_units", units: ["101"], year: 2020 })).toThrow(
      "ids u1, u2",
    );
  });

  it("removes one vehicle by its id, or by a number only it has", () => {
    const byId = fleetChange(saved, [], { action: "remove_units", units: ["u1"] });
    expect(byId.doc?.units.map((u) => u.id)).toEqual(["u2", "u3"]);
    const byNumber = fleetChange(saved, [], { action: "remove_units", units: ["102"] });
    expect(byNumber.doc?.units.map((u) => u.id)).toEqual(["u1", "u2"]);
    expect(() => fleetChange(saved, [], { action: "remove_units", units: ["999"] })).toThrow(
      "no fleet vehicle 999",
    );
  });
});
