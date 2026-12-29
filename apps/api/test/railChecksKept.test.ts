import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECKS_KEPT_MS,
  checksKey,
  checksPiece,
  PARTIAL_CHECKS_KEPT_MS,
  forgetKeptChecks,
  keptChecks,
  type RailwayChecked,
} from "../src/simulation/project-runs/edits";

/**
 * SYR-B1: check_railway built the whole railway again for every piece of its answer, and the Syrian railway's
 * checks ran into the 300 s limit while the other agents waited. One build of a saved railway's checks is now kept
 * for a while, and the pieces come from it.
 */

/** Checks with `n` findings, errors first, finding i about element i at (i, 0). */
function checks(n: number): RailwayChecked {
  return {
    summary: { stations: 1, tracks: 1, lines: 0, track_km: 1, route_km: 1, errors: n, warnings: 0 },
    findings: Array.from({ length: n }, (_, i) => ({
      severity: i < n / 2 ? "error" : "warning",
      text: `finding ${i}`,
      element: i,
      at: [i, 0] as [number, number],
    })),
    line_problems: [],
    terrain: null,
    catalogue: {},
  } as unknown as RailwayChecked;
}

beforeEach(() => forgetKeptChecks());

describe("a railway's checks kept for its pieces", () => {
  it("builds once for calls on the same saved railway, also while the build runs", async () => {
    let builds = 0;
    const build = async () => {
      builds++;
      await new Promise((r) => setTimeout(r, 5));
      return checks(3);
    };
    const [a, b] = await Promise.all([keptChecks("k", build), keptChecks("k", build)]);
    const c = await keptChecks("k", build);
    expect(builds).toBe(1);
    expect(a).toBe(b);
    expect(c).toBe(a);
    // Another saved version is another key.
    await keptChecks("k2", build);
    expect(builds).toBe(2);
  });

  it("builds again once the checks are older than the time they are kept", async () => {
    let t = 1_000;
    let builds = 0;
    const build = () => Promise.resolve((builds++, checks(1)));
    await keptChecks("k", build, () => t);
    t += CHECKS_KEPT_MS + 1;
    await keptChecks("k", build, () => t);
    expect(builds).toBe(2);
  });

  it("keeps the checks from when the build is done, and checks missing streets only briefly", async () => {
    let t = 0;
    let builds = 0;
    const slow = async () => {
      builds++;
      t += 4 * 60_000;
      return checks(1);
    };
    await keptChecks("k", slow, () => t);
    t += CHECKS_KEPT_MS - 1;
    await keptChecks("k", slow, () => t);
    expect(builds).toBe(1);
    const partial = () =>
      Promise.resolve((builds++, { ...checks(1), streets: "3 of 9 street tiles did not load" }));
    await keptChecks("p", partial, () => t);
    t += PARTIAL_CHECKS_KEPT_MS + 1;
    await keptChecks("p", partial, () => t);
    expect(builds).toBe(3);
  });

  it("tells a proposal's draft from the live railway of the same version", () => {
    const live = { railway: { version: 8 } };
    const draft = { railway: { version: 8, proposal: { id: "pr1" } } };
    expect(checksKey("p", undefined, live, [])).not.toBe(checksKey("p", undefined, draft, []));
  });

  it("does not keep a failed build", async () => {
    let builds = 0;
    const failing = () => Promise.reject(new Error(`build ${++builds} failed`));
    await expect(keptChecks("k", failing)).rejects.toThrow("build 1 failed");
    await expect(keptChecks("k", failing)).rejects.toThrow("build 2 failed");
  });
});

describe("the findings piece given from kept checks", () => {
  const all = checks(150);

  it("gives the first 60 with truncated when no piece is asked for", () => {
    const r = checksPiece(all);
    expect(r.findings).toHaveLength(60);
    expect(r.truncated).toBe(true);
    expect(r.findings_page).toBeUndefined();
    expect(checksPiece(checks(10)).truncated).toBeUndefined();
  });

  it("gives the piece asked for, filtered, with its totals", () => {
    const r = checksPiece(all, { from: 100, count: 100 });
    expect(r.findings.map((f) => f.element)).toEqual(Array.from({ length: 50 }, (_, i) => 100 + i));
    expect(r.findings_page).toEqual({ total: 150, from: 100 });
    expect(r.truncated).toBeUndefined();
    const w = checksPiece(all, { severity: ["warning"], count: 10 });
    expect(w.findings[0]!.element).toBe(75);
    expect(w.findings_page).toEqual({ total: 75, from: 0, next_from: 10 });
    const box = checksPiece(all, { within: [3, -1, 5, 1] });
    expect(box.findings.map((f) => f.element)).toEqual([3, 4, 5]);
    // The kept checks stay whole for the next piece.
    expect(all.findings).toHaveLength(150);
  });
});
