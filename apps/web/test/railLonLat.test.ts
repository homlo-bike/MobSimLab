import { describe, expect, it } from "vitest";
import { railLonLat } from "../src/features/area/outside";

describe("railLonLat", () => {
  it("places a railway point as the rail engine does, far from the origin too (retest 2026-12-08)", () => {
    const origin: [number, number] = [35.971784, 31.970148];
    // From crates/rail-design/src/proj.rs `LocalTm::to_lonlat` with the Syria test's origin.
    const want: [number, number, number, number][] = [
      [29599.736, 166917.125, 36.290233359, 33.474858722], // Damascus Qadam, 167 km north
      [-50000, 300000, 35.426226925, 34.673815894],
      [0, 0, 35.971784, 31.970148],
      [1000, -2000, 35.982361285, 31.952111038],
    ];
    for (const [x, y, lon, lat] of want) {
      const [gotLon, gotLat] = railLonLat(origin, x, y);
      // Within 1 cm.
      expect(Math.abs(gotLon - lon) * 111_320 * Math.cos((lat * Math.PI) / 180)).toBeLessThan(0.01);
      expect(Math.abs(gotLat - lat) * 110_574).toBeLessThan(0.01);
    }
  });
});
