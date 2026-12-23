import { describe, expect, it } from "vitest";
import {
  RETIRED_CONSISTS,
  trainById,
  upgradeLine,
  upgradeLines,
} from "../src/features/railways/serviceLines";
import { TRAINS } from "../src/features/railways/trains";
import type { Network, ServiceLine } from "../src/features/railways/types";

const line = (vehicle: string, units: number) => ({ id: "L1", vehicle, units }) as unknown as ServiceLine;

describe("catalogue entries that were whole coupled trains", () => {
  it("each names a vehicle of the catalogue and is itself gone from it", () => {
    for (const [old, [unit]] of Object.entries(RETIRED_CONSISTS)) {
      expect(TRAINS.some((t) => t.id === unit)).toBe(true);
      expect(TRAINS.some((t) => t.id === old)).toBe(false);
    }
  });

  it("an old id still finds the whole train, built from its vehicle", () => {
    const unit = trainById("siemens_s70-twin-cities")!;
    const old = trainById("siemens_s70-twin-cities-3car")!;
    expect(old.length_m).toBeCloseTo(unit.length_m * 3, 2);
    expect(old.capacity).toBe(unit.capacity * 3);
    expect(old.top_speed_kmh).toBe(unit.top_speed_kmh);
  });

  it("a line on an old id moves to the vehicle with the units multiplied", () => {
    expect(upgradeLine(line("siemens_s700-minneapolis-4car", 2))).toMatchObject({
      vehicle: "siemens_s700-minneapolis",
      units: 8,
    });
    const same = line("siemens_s700-san-diego", 3);
    expect(upgradeLine(same)).toBe(same);
  });

  it("a drawing without old ids is returned unchanged", () => {
    const doc = { lines: [line("siemens_s700-san-diego", 3)] } as unknown as Network;
    expect(upgradeLines(doc)).toBe(doc);
    const old = { lines: [line("siemens_s70-ultra-short-salt-lake-city-2car", 1)] } as unknown as Network;
    expect(upgradeLines(old).lines![0]).toMatchObject({
      vehicle: "siemens_s70-ultra-short-salt-lake-city",
      units: 2,
    });
  });
});
