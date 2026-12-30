import { describe, expect, it, vi } from "vitest";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { type FixTexts, railIssueFix } from "../src/features/railways/railFixes";
import type { EngineMsg } from "../src/i18n/engine";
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
  setStorage: "Set to storage",
  deleteTrack: "Delete track",
  selectTrack: "Select track",
  removeExtraPoints: "Remove extra points",
  tidyPoints: (count: string) => `Tidy whole track (drop ${count} points)`,
  addChangeover: "Add changeover point",
  matchLevel: "Match joined level",
  deleteChangeover: "Delete changeover point",
  adviceJoinStorage: "Join its station track.",
  adviceSameGauge: "Join the same gauge.",
  lengthenPlatform: (l) => `Lengthen platform to ${l}`,
  selectStation: "Select station",
  selectSwitch: "Select switch",
  selectSignal: "Select signal",
  makeMainSignal: "Make main signal",
  deleteSignal: "Delete signal",
  adviceDiamondFlat: "Change the angle.",
  resetSignals: "Reset to generated signals",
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
  return { doc, setDoc: vi.fn(), select: vi.fn(), showIssue: vi.fn(), local, remove: vi.fn() };
}

function issue(key: string, args: Record<string, string | EngineMsg>, at: LonLat | null): IssueView {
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

  it("tidies a track drawn with many close points on a squeezed curve", () => {
    const d = drawing();
    const zig = Array.from({ length: 8 }, (_, i) => ({ x: 80 * (i + 1), y: i % 2 ? 8 : -8 }));
    const centre: [number, number][] = [[0, 0], ...zig.map((p): [number, number] => [p.x, p.y]), [720, 0]];
    const a = { ...actions({ ...d, tracks: [{ ...d.tracks[0]!, points: zig }] }), centreOf: () => centre };
    const f = railIssueFix(issue("rail.alignment.radius_below_minimum_squeezed", {}, [0.16, 0.008]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Show point", "Tidy whole track (drop 6 points)"]);
    // Not offered on other findings of the track, nor without the built track to measure along.
    const other = railIssueFix(issue("rail.terrain.street_track_above", {}, [0.16, 0.008]), a, tx);
    expect(other.fixes?.some((x) => x.label.startsWith("Tidy"))).toBe(false);
    const unbuilt = railIssueFix(
      issue("rail.alignment.radius_below_minimum_squeezed", {}, [0.16, 0.008]),
      actions(a.doc),
      tx,
    );
    expect(unbuilt.fixes?.map((x) => x.label)).toEqual(["Show point"]);
    f.fixes![1]!.run();
    const next: Network = a.setDoc.mock.calls[0]![0];
    expect(next.tracks[0]!.points).toEqual([zig[0], zig[7]]);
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
    expect(railIssueFix(issue("rail.track.joins_other_gauge", {}, null), a, tx)).toEqual({
      advice: "Join the same gauge.",
    });
    expect(railIssueFix({ ...issue("rail.station.track_unreached", {}, null), ref_id: null }, a, tx)).toEqual(
      {},
    );
  });

  it("selects what a finding without a fix of its own is about", () => {
    const a = actions(drawing());
    const f = railIssueFix(issue("rail.track.through_station", {}, [0.1, 0]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Select track"]);
    f.fixes![0]!.run();
    expect(a.select).toHaveBeenCalledWith({ id: 1 });
  });

  it("lengthens a short platform to the train plus the stopping tolerance", () => {
    const d = drawing();
    d.stations = [
      {
        id: 7,
        name: "A",
        x: 0,
        y: 0,
        rotation_deg: 0,
        level: "street",
        side_platforms: 2,
        island_platforms: 0,
        platform_length_m: 30,
      },
    ];
    const a = actions(d);
    const f = railIssueFix(
      { ...issue("rail.station.platform_short", { train: "40 m", tolerance: "5 m" }, [0, 0]), ref_id: 7 },
      a,
      tx,
    );
    expect(f.fixes?.map((x) => x.label)).toEqual(["Lengthen platform to 45 m"]);
    f.fixes![0]!.run();
    expect((a.setDoc.mock.calls[0]![0] as Network).stations[0]!.platform_length_m).toBe(45);
  });

  it("ends an open track at a buffer stop by making it a storage track", () => {
    const a = actions(drawing());
    const f = railIssueFix(issue("rail.track.open_end", {}, [0.3, 0]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Set to storage"]);
    f.fixes![0]!.run();
    expect((a.setDoc.mock.calls[0]![0] as Network).tracks[0]!.use).toBe("storage");
  });

  it("removes control points that lie on top of the one before", () => {
    const d = drawing();
    d.tracks[0]!.points.splice(1, 0, { x: 100.2, y: 0 }, { x: 100.3, y: 0.1 });
    const a = actions(d);
    const f = railIssueFix(issue("rail.track.stacked_points", { count: "2" }, [0.1, 0]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Remove extra points"]);
    f.fixes![0]!.run();
    expect((a.setDoc.mock.calls[0]![0] as Network).tracks[0]!.points).toHaveLength(3);
  });

  it("moves the end at the join to the level of the track it joins", () => {
    const a = actions(drawing());
    const f = railIssueFix(
      issue(
        "rail.track.join_level_differs_track",
        { level: { key: "rail.level.street" }, other_level: { key: "rail.level.elevated" }, height: "6.0 m" },
        [0, 0],
      ),
      a,
      tx,
    );
    expect(f.fixes?.map((x) => x.label)).toEqual(["Match joined level"]);
    f.fixes![0]!.run();
    const t = (a.setDoc.mock.calls[0]![0] as Network).tracks[0]!;
    expect(t.start).toMatchObject({ type: "free", level: "elevated" });
    expect(t.level).toBe("street");
  });

  it("adds a changeover point at a join of two systems, and deletes one that marks no join", () => {
    const a = actions(drawing());
    const f = railIssueFix(issue("rail.track.joins_other_system_track", {}, [0.3, 0]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Add changeover point"]);
    f.fixes![0]!.run();
    const next = a.setDoc.mock.calls[0]![0] as Network;
    expect(next.changeovers).toEqual([expect.objectContaining({ x: 300, y: 0 })]);
    const id = next.changeovers![0]!.id;
    const b = actions(next);
    const g = railIssueFix({ ...issue("rail.changeover.no_join", {}, [0.3, 0]), ref_id: id }, b, tx);
    expect(g.fixes?.map((x) => x.label)).toEqual(["Delete changeover point"]);
    g.fixes![0]!.run();
    expect(b.remove).toHaveBeenCalledWith(id);
  });

  it("offers to take the track over or under a street it may not cross on the level", () => {
    const a = actions(drawing());
    const f = railIssueFix(issue("rail.street.motorway", { name: "M5" }, [0.2, 0.05]), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Make elevated", "Make underground"]);
    f.fixes![1]!.run();
    expect((a.setDoc.mock.calls[0]![0] as Network).tracks[0]!.points[1]!.level).toBe("underground");
  });

  it("puts back the generated signals where a storage track has no signal to leave by", () => {
    const a = { ...actions(drawing()), resetSignals: vi.fn() };
    const f = railIssueFix(issue("rail.plan.storage_no_exit_signal", { track: "S1" }, null), a, tx);
    expect(f.fixes?.map((x) => x.label)).toEqual(["Reset to generated signals"]);
    f.fixes![0]!.run();
    expect(a.resetSignals).toHaveBeenCalled();
  });
});
