import { describe, expect, it } from "vitest";
import { lineInput, railLine } from "../src/agents/network.service";
import { projectTrack, routeAlongTrack, STATION_MATCH_M } from "../src/agents/project-track";
import type { Line, ScenarioDoc } from "../src/agents/scenario";
import { useTrack, withValues } from "../src/agents/values";

/**
 * A drawing in metres round its origin: three stations on a line that bends through a corner point, a branch
 * that leaves the first track at a switch 4 km along it, and a station no track leads to.
 *
 *   A (0,0) ── (10 000,0) ── B (10 000, 5 000) ── C (10 000, 12 000)
 *        └ switch at 4 000 m ── D (4 000, 3 000)                         E (50 000, 50 000)
 */
const ORIGIN: [number, number] = [36.3, 33.5];
const drawing = {
  origin: ORIGIN,
  mode: "regional_rail",
  stations: [
    { id: 1, name: "A", x: 0, y: 0 },
    { id: 2, name: "B", x: 10_000, y: 5_000 },
    { id: 3, name: "C", x: 10_000, y: 12_000 },
    { id: 4, name: "D", x: 4_000, y: 3_000 },
    { id: 5, name: "E", x: 50_000, y: 50_000 },
  ],
  tracks: [
    {
      id: 10,
      start: { type: "station", station: 1, end: 1, tracks: [0] },
      end: { type: "station", station: 2, end: 0, tracks: [0] },
      points: [{ x: 10_000, y: 0 }],
    },
    {
      id: 11,
      start: { type: "station", station: 2, end: 1, tracks: [0] },
      end: { type: "station", station: 3, end: 0, tracks: [0] },
      points: [],
    },
    {
      id: 12,
      start: { type: "switch", switch: 20, leg: 1 },
      end: { type: "station", station: 4, end: 0, tracks: [0] },
      points: [],
    },
  ],
  switches: [{ id: 20, kind: "turnout", track: 10, s: 4_000, element: "x", side: 1, direction: 1 }],
};
const track = projectTrack(drawing)!;
const at = (x: number, y: number, id: string) => {
  const [lon, lat] = track.toLonLat([x, y]);
  return { id, lon, lat };
};
const A = at(0, 0, "A");
const B = at(10_000, 5_000, "B");
const C = at(10_000, 12_000, "C");
const D = at(4_000, 3_000, "D");
const line = (stop_ids: string[], route?: [number, number][]): Line =>
  ({
    id: "R1",
    name: "R1",
    mode: "regional_rail",
    stop_ids,
    headways: [],
    ...(route ? { route } : {}),
  }) as unknown as Line;

describe("a rail line along the linked project's drawn track (#344)", () => {
  it("follows the track through its corner points, not the straight line between the stations", () => {
    const r = routeAlongTrack(track, [A, B, C]);
    if (!("coords" in r)) throw new Error(r.reason);
    // A to B along the track is 10 km + 5 km; straight it is 11.2 km.
    expect(r.legs_m[0]).toBeCloseTo(15_000, 0);
    expect(r.legs_m[1]).toBeCloseTo(7_000, 0);
    // The line's points are in degrees and pass the corner.
    const corner = track.toLonLat([10_000, 0]);
    expect(r.coords.some(([x, y]) => Math.abs(x - corner[0]) < 1e-9 && Math.abs(y - corner[1]) < 1e-9)).toBe(
      true,
    );
  });

  it("takes a branch at its switch, where the track it sits on is cut", () => {
    const r = routeAlongTrack(track, [D, B]);
    if (!("coords" in r)) throw new Error(r.reason);
    // D to the switch 3 km, then the rest of the first track: 6 km + 5 km.
    expect(r.legs_m[0]).toBeCloseTo(14_000, 0);
    const back = routeAlongTrack(track, [D, A]);
    if (!("coords" in back)) throw new Error(back.reason);
    expect(back.legs_m[0]).toBeCloseTo(7_000, 0);
  });

  it("says why when a station is not at a station of the drawing, or no track joins two stations", () => {
    const off = at(0, STATION_MATCH_M + 400, "X");
    expect(routeAlongTrack(track, [off, B])).toEqual({
      reason: "station X is not at a station of the project's railway drawing (the nearest is 900 m away)",
    });
    const E = at(50_000, 50_000, "E");
    expect(routeAlongTrack(track, [A, E])).toEqual({
      reason: "no drawn track joins A and E in the project's railway drawing",
    });
  });

  it("gives no graph for a project without a railway drawing", () => {
    expect(projectTrack(undefined)).toBeNull();
    expect(projectTrack({ origin: ORIGIN, stations: [], tracks: [] })).toBeNull();
    expect(projectTrack({ stations: drawing.stations, tracks: drawing.tracks })).toBeNull();
  });

  it("lays a line of a linked scenario along the track, and falls back to straight lines with the reason", () => {
    const r = railLine(line(["A", "B", "C"]), [A, B, C], "h", track);
    expect(r.source).toBe("project-railway");
    expect(r.directions[0]!.length_m).toBe(22_000);
    expect(r.directions[1]!.length_m).toBe(22_000);
    expect(r.issues).toEqual([]);
    // Longer than straight between the stations, so the run time is longer too.
    const straight = railLine(line(["A", "B", "C"]), [A, B, C], "h", null);
    expect(straight.source).toBe("straight");
    expect(straight.directions[0]!.length_m).toBeLessThan(18_300);
    expect(r.directions[0]!.run_s[1]!).toBeGreaterThan(straight.directions[0]!.run_s[1]!);
    // A geometry the agent gives still wins.
    const given = railLine(
      line(
        ["A", "B"],
        [
          [A.lon, A.lat],
          [B.lon, B.lat],
        ],
      ),
      [A, B],
      "h",
      track,
    );
    expect(given.source).toBe("given-route");
    // A station off the drawing: straight lines, and the issue says why.
    const off = at(0, 900, "X");
    const fallback = railLine(line(["X", "B"]), [off, B], "h", track);
    expect(fallback.source).toBe("straight");
    expect(fallback.issues[0]).toMatch(
      /station X is not at a station of the project's railway drawing.*straight lines/,
    );
  });

  it("routes a line again when the linked project's drawing changes", () => {
    const doc = { stops: [A, B].map((s) => ({ ...s, name: s.id })), lines: [line(["A", "B"])], routed: {} };
    const input = (t: typeof track | null) =>
      withValues(() => {
        useTrack(t);
        return lineInput(doc as unknown as ScenarioDoc, doc.lines[0]!);
      });
    const moved = projectTrack({
      ...drawing,
      tracks: drawing.tracks.map((t) => (t.id === 10 ? { ...t, points: [{ x: 9_000, y: 0 }] } : t)),
    });
    expect(input(track)).toBe(input(track));
    expect(input(track)).not.toBe(input(null));
    expect(input(track)).not.toBe(input(moved));
  });
});
