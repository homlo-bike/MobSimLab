import { describe, expect, it, vi } from "vitest";
import type { CornerMovesFound, TrackCornerMoves } from "../src/simulation/project-runs/corner-moves";
import { curveFixAnswer, MAX_CORNERS, registerCurveFixTools } from "../src/agents/curve-fixes.tools";
import type { RunToolHost } from "../src/agents/run.tools";
import type { ProjectRunsService } from "../src/simulation/project-runs";

const PROJECT = "11111111-1111-4111-8111-111111111111";

const corner = (lon: number) => ({
  lonlat: [lon, 33.5] as [number, number],
  radius_m: null,
  transition_m: null,
  level: null,
});

function track(id: number, over: Partial<TrackCornerMoves> = {}): TrackCornerMoves {
  return {
    track: id,
    target_speed_kmh: 120,
    curves: [
      {
        corner: 0,
        lonlat: [36.31, 33.5],
        target_radius_m: 600,
        radius_m: 368.48,
        speed_kmh: 95,
        squeezed: true,
        new_radius_m: 615.87,
        new_speed_kmh: 120,
        reached: true,
        held_by: null,
      },
    ],
    moves: [{ corner: 0, from: [36.31, 33.5], to: [36.3101, 33.5002], moved_m: 25 }],
    radius_changes: [],
    tighter: [],
    corners: [corner(36.3101), corner(36.312)],
    ...over,
  };
}

function found(over: Partial<CornerMovesFound> = {}): CornerMovesFound {
  return { tracks: [track(4)], skipped: [], more_tracks: [], terrain: null, version: 12, ...over };
}

describe("curveFixAnswer", () => {
  it("gives ready change_rail_track changes with the railway's version", () => {
    const a = curveFixAnswer(found());
    expect(a.version).toBe(12);
    expect(a.summary).toEqual({ tracks: 1, tight_curves: 1, lifted: 1, changes: 1 });
    expect(a.changes).toEqual([
      { tool: "change_rail_track", track: 4, corners: [corner(36.3101), corner(36.312)] },
    ]);
    expect(a).not.toHaveProperty("skipped");
    expect(String(a.note)).toContain("Nothing was saved");
  });

  it("leaves out tracks with nothing to change, and those with more corners than change_rail_track takes", () => {
    const many = Array.from({ length: MAX_CORNERS + 1 }, (_, k) => corner(36 + k / 1000));
    const a = curveFixAnswer(
      found({
        tracks: [track(4, { corners: null, moves: [] }), track(5, { corners: many })],
        skipped: [[9, "track 9 is not in the railway"]],
        more_tracks: [11],
        terrain: "heights did not load",
      }),
    );
    expect(a.changes).toEqual([]);
    expect(a.too_many_corners).toEqual([5]);
    expect(a.skipped).toEqual([{ track: 9, why: "track 9 is not in the railway" }]);
    expect(a.more_tracks).toEqual([11]);
    expect(a.terrain).toBe("heights did not load");
  });
});

describe("suggest_curve_fixes", () => {
  /** The tool's handler, registered on a host that hands back what it is given. */
  function tool(answer: CornerMovesFound | null) {
    let handler: ((a: Record<string, unknown>) => Promise<unknown>) | null = null;
    let config: Record<string, unknown> = {};
    const railwayCornerMoves = vi.fn(async () => answer);
    const h = {
      server: {
        registerTool: (_name: string, c: Record<string, unknown>, fn: typeof handler) => {
          config = c;
          handler = fn;
        },
      },
      userId: "u",
      role: "user",
      connectionId: "c",
      clientName: "test",
      requestId: null,
      run: (_scope: unknown, fn: (a: Record<string, unknown>) => Promise<unknown>) => fn,
    } as unknown as RunToolHost;
    registerCurveFixTools(h, { projectRuns: { railwayCornerMoves } as unknown as ProjectRunsService });
    return { call: (a: Record<string, unknown>) => handler!(a), railwayCornerMoves, config };
  }

  it("is read-only and passes the ask on without the project", async () => {
    const t = tool(found());
    expect(t.config.annotations).toMatchObject({ readOnlyHint: true });
    const r = (await t.call({ project_id: PROJECT, tracks: [4], max_move_m: 30, scenario: "s1" })) as {
      changes: unknown[];
      scenario: string;
      note: string;
    };
    expect(r.changes).toHaveLength(1);
    // The changes are for that scenario's railway, so the agent is told to apply them there.
    expect(r.scenario).toBe("s1");
    expect(r.note).toMatch(/scenario "s1"/);
    expect(t.railwayCornerMoves).toHaveBeenCalledWith(expect.anything(), PROJECT, {
      tracks: [4],
      max_move_m: 30,
      scenario: "s1",
    });
  });

  it("asks for tracks or an area, a box the right way round, and a railway", async () => {
    await expect(tool(found()).call({ project_id: PROJECT })).rejects.toThrow(/tracks, or give an area/);
    await expect(tool(found()).call({ project_id: PROJECT, area: [37, 33, 36, 34] })).rejects.toThrow(
      /west below east/,
    );
    await expect(tool(null).call({ project_id: PROJECT, tracks: [1] })).rejects.toThrow(/no railway/);
  });
});
