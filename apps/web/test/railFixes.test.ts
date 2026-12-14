import { describe, expect, it, vi } from "vitest";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { type FixTexts, railIssueFix } from "../src/features/railways/railFixes";
import type { IssueView, LonLat, Network } from "../src/features/railways/types";

const tx: FixTexts = {
  setRadius: (r) => `Set radius ${r}`,
  widenAll: "Widen all curves",
  showPoint: "Show point",
  showSteepest: "Show steepest part",
  makeElevated: "Make elevated",
  makeUnderground: "Make underground",
  adviceRampLength: "Lengthen the track.",
  adviceStationGround: "Regrade the street.",
};

/** A drawing with one track bending at three corner points; local metres are the degrees times 1000. */
function drawing(): Network {
  const d = emptyNetwork("tram", [0, 0]);
  const t = {
    ...newTrack(
      d,
      { type: "free", x: 0, y: 0 },
      { tracks: 1, level: "street", power: "auto", use: "running" },
    ),
    id: 1,
    points: [
      { x: 100, y: 0, radius_m: 20 },
      { x: 200, y: 50, radius_m: 30 },
      { x: 300, y: 0 },
    ],
  };
  return { ...d, tracks: [t] };
}
const local = (ll: LonLat): [number, number] => [ll[0] * 1000, ll[1] * 1000];

function actions(doc: Network) {
  return { doc, setDoc: vi.fn(), select: vi.fn(), showIssue: vi.fn(), local };
}

function issue(key: string, args: Record<string, string>, at: LonLat | null): IssueView {
  return { severity: "error", text: key, msg: { key, args }, at, ref_id: 1 };
}

describe("fixes of the railway checks", () => {
  it("sets a curve below the minimum to the minimum radius", () => {
    const a = actions(drawing());
    const f = railIssueFix(
      issue("rail.alignment.radius_below_minimum", { radius: "20 m", minimum: "25 m" }, [0.1, 0]),
      a,
      tx,
    );
    expect(f.fixes?.map((x) => x.label)).toEqual(["Set radius 25 m"]);
    f.fixes![0]!.run();
    const next: Network = a.setDoc.mock.calls[0]![0];
    expect(next.tracks[0]!.points.map((p) => p.radius_m)).toEqual([25, 30, undefined]);
  });

  it("widens every curve of a track below the recommended radius", () => {
    const a = actions(drawing());
    const f = railIssueFix(
      issue(
        "rail.alignment.radius_below_recommended_many",
        { recommended: "25 m", radius: "20 m" },
        [0.1, 0],
      ),
      a,
      tx,
    );
    f.fixes![0]!.run();
    const next: Network = a.setDoc.mock.calls[0]![0];
    expect(next.tracks[0]!.points.map((p) => p.radius_m)).toEqual([25, 30, undefined]);
  });

  it("selects the point when the curve does not fit between its neighbours", () => {
    const a = actions(drawing());
    const f = railIssueFix(issue("rail.alignment.turn_too_sharp", {}, [0.2, 0.05]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Show point"]);
    f.fixes![0]!.run();
    expect(a.select).toHaveBeenCalledWith({ id: 1, pi: 1 });
  });

  it("puts a street-level stretch above the ground on an elevated level from the nearest point", () => {
    const a = actions(drawing());
    const f = railIssueFix(issue("rail.terrain.street_track_above", {}, [0.29, 0.01]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Make elevated"]);
    f.fixes![0]!.run();
    const next: Network = a.setDoc.mock.calls[0]![0];
    expect(next.tracks[0]!.points[2]!.level).toBe("elevated");
  });

  it("gives advice where no change is safe, and nothing for other findings", () => {
    const a = actions(drawing());
    expect(railIssueFix(issue("rail.alignment.ramp_too_long", {}, null), a, tx)).toEqual({
      advice: "Lengthen the track.",
    });
    expect(railIssueFix(issue("rail.track.open_end", {}, null), a, tx)).toEqual({});
  });
});
