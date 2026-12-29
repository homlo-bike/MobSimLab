import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";
import { acceptFinding, acceptFindings } from "../src/features/railways/doc";
import type { Network, Track } from "../src/features/railways/types";
import { designChecks, type RawFinding } from "../src/server/designChecks";
import { pageFindings, railwayChange, railwayCheck, type RailFinding } from "../src/server/railEdit";

/**
 * The agent tool gaps the Syria build ran into (23 Dec 2026): curve findings accepted one save at a time, no tool
 * for system changeover points, and findings that could not be read past the first 60 (railway) or 300 (checks).
 */

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});

const ORIGIN: [number, number] = [7, 50.9];
const deg = (x: number, y: number): [number, number] => [
  ORIGIN[0] + x / (111_320 * Math.cos((ORIGIN[1] * Math.PI) / 180)),
  ORIGIN[1] + y / 110_574,
];
const heights = async (pts: [number, number][]) => pts.map(() => 100);

/** A metro track with two corner points too close together for the minimum radius. */
function tight(): Network {
  const track = {
    id: 1,
    name: "",
    start: { type: "free", x: 0, y: 0 },
    end: { type: "free", x: 0, y: 120 },
    points: [
      { x: 100, y: 0 },
      { x: 120, y: 100 },
    ],
    tracks: 1,
    level: "street",
  } as unknown as Track;
  return { origin: ORIGIN, mode: "metro", stations: [], tracks: [track], switches: [] };
}

/** A regional track and a tram track whose free ends meet at (0, 0). */
function twoSystems(): Network {
  const straight = (id: number, from: number, to: number, mode?: string) =>
    ({
      id,
      name: "",
      start: { type: "free", x: from, y: 0 },
      end: { type: "free", x: to, y: 0 },
      points: [],
      tracks: 1,
      level: "street",
      ...(mode ? { mode } : {}),
    }) as unknown as Track;
  return {
    origin: ORIGIN,
    mode: "regional_rail",
    stations: [],
    tracks: [straight(1, -400, 0), straight(2, 0, 400, "tram")],
    switches: [],
  };
}

describe("accepting many findings in one change", () => {
  it("gives the same acceptances as accepting them one by one", () => {
    const doc: Network = {
      ...tight(),
      accepted: [
        { kind: "curve", track: 1, x: 100, y: 0, reason: "old" },
        { kind: "curve", track: 9, x: 0, y: 0, reason: "track deleted since" },
        { kind: "gradient", track: 1, x: 100, y: 0, reason: "terrain beside a cutting" },
      ],
    };
    const asks = [
      { kind: "curve" as const, track: 1, x: 101, y: 0, reason: "new" },
      { kind: "curve" as const, track: 1, x: 120, y: 100, reason: "second curve" },
      // The same finding twice: the later reason counts.
      { kind: "curve" as const, track: 1, x: 121, y: 100, reason: "second curve, later" },
    ];
    const oneByOne = asks.reduce((d, a) => acceptFinding(d, a, a.reason), doc);
    const together = acceptFindings(doc, asks);
    const reasons = (n: Network) => n.accepted!.map((a) => `${a.kind} ${a.track} ${a.reason}`).sort();
    expect(reasons(together)).toEqual(reasons(oneByOne));
    expect(reasons(together)).toEqual([
      "curve 1 new",
      "curve 1 second curve, later",
      "gradient 1 terrain beside a cutting",
    ]);
  });

  it("drops an earlier acceptance that any new one names, as one by one does", () => {
    // Gradient findings within 100 m are one: E is named by A, A by B, but E not by B.
    const doc: Network = {
      ...tight(),
      accepted: [{ kind: "gradient", track: 1, x: 0, y: 0, reason: "E" }],
    };
    const asks = [
      { kind: "gradient" as const, track: 1, x: 90, y: 0, reason: "A" },
      { kind: "gradient" as const, track: 1, x: 180, y: 0, reason: "B" },
    ];
    const oneByOne = asks.reduce((d, a) => acceptFinding(d, a, a.reason), doc);
    expect(oneByOne.accepted!.map((a) => a.reason)).toEqual(["B"]);
    expect(acceptFindings(doc, asks).accepted!.map((a) => a.reason)).toEqual(["B"]);
  });

  it("accepts every curve finding of a railway with one change", async () => {
    const before = await railwayCheck(tight(), null, heights, Infinity);
    const curves = before!.findings.filter((f) => f.accept?.kind === "curve");
    expect(curves.length).toBeGreaterThan(0);
    const r = await railwayChange(
      tight(),
      null,
      {
        action: "accept_findings",
        findings: curves.map((f) => ({ ...f.accept!, reason: "speed section km 0.0-0.3: 40 km/h" })),
      },
      heights,
    );
    expect(r.doc.accepted).toHaveLength(curves.length);
    expect(r.findings.filter((f) => f.accept?.kind === "curve")).toEqual([]);
    expect(r.summary.errors).toBeLessThan(before!.summary.errors);
  });

  it("accepts a turnout kept on a tight curve, so it counts as information (Syria, SYR-G1)", async () => {
    // A regional line bending through 300 m, and a junction placed in the middle of the curve.
    const doc: Network = {
      origin: ORIGIN,
      mode: "regional_rail",
      stations: [],
      tracks: [
        {
          id: 1,
          name: "",
          start: { type: "free", x: 0, y: 0 },
          end: { type: "free", x: 4000, y: 0 },
          points: [{ x: 2000, y: 400, radius_m: 300 }],
          tracks: 1,
          level: "street",
        } as unknown as Track,
      ],
      switches: [],
    };
    const placed = await railwayChange(
      doc,
      null,
      { action: "add_switch", kind: "turnout", near: deg(2000, 394) },
      heights,
    );
    const onCurve = (r: { findings: readonly RailFinding[] }) =>
      r.findings.filter((f) => f.accept?.kind === "switch");
    const found = onCurve(placed);
    expect(found).toHaveLength(1);
    expect(found[0]!.severity).toBe("error");
    expect(found[0]!.accept).toMatchObject({ kind: "switch", track: placed.made });
    const r = await railwayChange(
      placed.doc,
      null,
      {
        action: "accept_findings",
        findings: [{ ...found[0]!.accept!, reason: "junction kept at 40 km/h" }],
      },
      heights,
    );
    expect(r.doc.accepted).toEqual([expect.objectContaining({ kind: "switch", track: placed.made })]);
    expect(onCurve(r)).toEqual([]);
    expect(r.summary.errors).toBe(placed.summary.errors - 1);
    // A switch that is not there is named as one.
    await expect(
      railwayChange(
        placed.doc,
        null,
        { action: "accept_findings", findings: [{ kind: "switch", track: 99, x: 0, y: 0, reason: "r" }] },
        heights,
      ),
    ).rejects.toThrow("the railway has no switch 99; nothing was accepted");
  });

  it("refuses the whole change when a track is not there or a reason is empty", async () => {
    await expect(
      railwayChange(
        tight(),
        null,
        {
          action: "accept_findings",
          findings: [
            { kind: "curve", track: 1, x: 100, y: 0, reason: "fine" },
            { kind: "curve", track: 7, x: 0, y: 0, reason: "fine" },
          ],
        },
        heights,
      ),
    ).rejects.toThrow("the railway has no track 7; nothing was accepted");
    await expect(
      railwayChange(
        tight(),
        null,
        { action: "accept_findings", findings: [{ kind: "curve", track: 1, x: 100, y: 0, reason: " " }] },
        heights,
      ),
    ).rejects.toThrow("a reason is empty");
  });
});

describe("an agent's system changeover points", () => {
  const joinWarnings = (findings: RailFinding[]) =>
    findings.filter((f) => f.severity === "warning" && f.text.includes("separate railway systems"));

  it("marks a join of two systems, so it is no longer a warning", async () => {
    const before = await railwayCheck(twoSystems(), null, heights, Infinity);
    expect(joinWarnings(before!.findings)).toHaveLength(1);
    const r = await railwayChange(
      twoSystems(),
      null,
      {
        action: "add_changeover",
        near: deg(2, 1),
        name: "Tram-train link",
        modes: ["tram", "regional_rail"],
      },
      heights,
    );
    expect(r.made).toBe(3);
    expect(r.doc.changeovers).toHaveLength(1);
    expect(r.doc.changeovers![0]).toMatchObject({
      id: 3,
      name: "Tram-train link",
      modes: ["tram", "regional_rail"],
    });
    expect(r.doc.changeovers![0]!.x).toBeCloseTo(2, 0);
    expect(joinWarnings(r.findings)).toEqual([]);
    expect(r.summary.warnings).toBe(before!.summary.warnings - 1);
  });

  it("moves one away from the join, clears its systems, and refuses one that is not there", async () => {
    const placed = (
      await railwayChange(
        twoSystems(),
        null,
        { action: "add_changeover", near: deg(0, 0), modes: ["tram"] },
        heights,
      )
    ).doc;
    const moved = await railwayChange(
      placed,
      null,
      { action: "change_changeover", changeover: 3, near: deg(200, 100), modes: [] },
      heights,
    );
    expect(moved.doc.changeovers![0]!.modes).toBeUndefined();
    expect(moved.doc.changeovers![0]!.x).toBeCloseTo(200, 0);
    // Away from any join: the join warns again, and the point says it marks no join.
    expect(joinWarnings(moved.findings)).toHaveLength(1);
    expect(moved.findings.some((f) => f.element === 3 && f.severity === "warning")).toBe(true);
    await expect(
      railwayChange(placed, null, { action: "change_changeover", changeover: 9, name: "x" }, heights),
    ).rejects.toThrow("the railway has no system changeover point 9; its changeover points are: 3");
    await expect(
      railwayChange(
        placed,
        null,
        { action: "add_changeover", near: deg(0, 0), vehicles: ["no-such-train"] },
        heights,
      ),
    ).rejects.toThrow('no train "no-such-train" in the catalogue');
  });

  it("is removed as any element is", async () => {
    const placed = (
      await railwayChange(twoSystems(), null, { action: "add_changeover", near: deg(0, 0) }, heights)
    ).doc;
    const r = await railwayChange(placed, null, { action: "remove", id: 3 }, heights);
    expect(r.doc.changeovers).toEqual([]);
  });
});

describe("findings in pieces", () => {
  const findings: RailFinding[] = Array.from({ length: 250 }, (_, i) => ({
    severity: i < 150 ? "error" : "warning",
    text: `finding ${i}`,
    element: (i % 5) + 1,
    at: [36 + i / 1000, 33] as [number, number],
  }));

  it("gives a piece, the total and where the next one starts", () => {
    const first = pageFindings(findings, {});
    expect(first.findings).toHaveLength(60);
    expect(first).toMatchObject({ total: 250, from: 0, next_from: 60 });
    const last = pageFindings(findings, { from: 200, count: 100 });
    expect(last.findings.map((f) => f.text)).toEqual(findings.slice(200).map((f) => f.text));
    expect(last.next_from).toBeUndefined();
  });

  it("keeps only the findings about some elements, of some severities, within a box", () => {
    const one = pageFindings(findings, { elements: [3], count: 1000 });
    expect(one.total).toBe(50);
    expect(one.findings.every((f) => f.element === 3)).toBe(true);
    const warnings = pageFindings(findings, { severity: ["warning"], elements: [3], count: 1000 });
    expect(warnings.total).toBe(20);
    const boxed = pageFindings(findings, { within: [36.0095, 32.9, 36.0195, 33.1], count: 1000 });
    expect(boxed.findings.map((f) => f.text)).toEqual(findings.slice(10, 20).map((f) => f.text));
  });

  it("lets the checks be read past the first 300", async () => {
    const raw: RawFinding[] = Array.from({ length: 700 }, (_, i) => ({
      part: "railway",
      about: "railway",
      severity: "error",
      text: `curve ${i}`,
      element: i,
    }));
    const fns = {
      railwayDoc: null,
      railway: async () => ({ findings: raw, notes: [] }),
      depots: async () => [],
      swept: async () => {
        throw new Error("not used");
      },
    };
    const first = await designChecks([], null, { modes: [], parts: ["railway"] }, fns);
    expect(first.findings).toHaveLength(300);
    expect(first).toMatchObject({ total: 700, from: 0, next_from: 300, truncated: true });
    expect(first.counts.error).toBe(700);
    const rest = await designChecks([], null, { modes: [], parts: ["railway"], from: 300, count: 1000 }, fns);
    expect(rest.findings.map((f) => f.text)).toEqual(raw.slice(300).map((f) => f.text));
    expect(rest.next_from).toBeUndefined();
    expect(rest.truncated).toBeUndefined();
  });
});
