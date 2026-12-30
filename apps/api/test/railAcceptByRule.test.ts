import { ConflictException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import {
  findingsByRule,
  MAX_ACCEPT_BY_RULE,
  registerRailAcceptTools,
  type RuleFinding,
} from "../src/agents/rail-accept.tools";
import { RailToolError } from "../src/agents/rail.tools";
import type { RunToolHost } from "../src/agents/run.tools";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const REC = "rail.alignment.radius_below_recommended";
const MIN = "rail.alignment.radius_below_minimum";

const curve = (track: number, at: [number, number], key = REC, severity = "warning"): RuleFinding => ({
  severity,
  at,
  accept: { kind: "curve", track, x: track * 10, y: 0 },
  rule: "curve_radius",
  key,
});
const FINDINGS: RuleFinding[] = [
  curve(1, [36.3, 33.5], MIN, "error"),
  curve(2, [36.3, 33.5]),
  curve(3, [37.2, 35.1]),
  // A finding without an accept field is never accepted, whatever its rule.
  { severity: "warning", at: [36.3, 33.5], rule: "curve_radius", key: "rail.alignment.no_room_to_ease" },
  {
    severity: "error",
    at: [36.3, 33.5],
    accept: { kind: "gradient", track: 4, x: 1, y: 2 },
    rule: "gradient",
    key: "rail.terrain.design_steep",
  },
];

describe("findingsByRule", () => {
  it("picks the acceptable findings of the rules named by key or by design rule", () => {
    expect(findingsByRule(FINDINGS, [REC]).map((f) => f.track)).toEqual([2, 3]);
    expect(findingsByRule(FINDINGS, ["curve_radius"]).map((f) => [f.track, f.by])).toEqual([
      [1, "curve_radius"],
      [2, "curve_radius"],
      [3, "curve_radius"],
    ]);
    expect(findingsByRule(FINDINGS, [REC, "gradient"]).map((f) => f.track)).toEqual([2, 3, 4]);
    expect(findingsByRule(FINDINGS, ["no_such_rule"])).toEqual([]);
  });

  it("keeps to the box and the severities asked for", () => {
    const south: [number, number, number, number] = [36, 33, 36.5, 34];
    expect(findingsByRule(FINDINGS, ["curve_radius"], south).map((f) => f.track)).toEqual([1, 2]);
    expect(findingsByRule(FINDINGS, ["curve_radius"], south, ["warning"]).map((f) => f.track)).toEqual([2]);
    // A finding with no place is outside every box.
    expect(findingsByRule([{ ...curve(9, [0, 0]), at: null }], [REC], [-180, -90, 180, 90])).toEqual([]);
  });
});

/** The tool registered on a fake server, with the railway's checks and edits mocked. */
function tool(version: number | null = 5, findings: RuleFinding[] = FINDINGS, terrain: string | null = null) {
  let handler: ((a: Record<string, unknown>) => Promise<unknown>) | null = null;
  const projectRuns = {
    railwayChecks: vi.fn(async () => ({
      summary: {},
      findings,
      line_problems: [],
      terrain,
      catalogue: {},
      version,
    })),
    railwayEdit: vi.fn(async (_a: unknown, _id: string, _ask: unknown, base: number | null) => {
      if (base !== 5) throw new ConflictException({ message: "stale", current: 5 });
      return { version: 6, updatedAt: "2026-12-30T09:00:00Z", summary: { errors: 1 }, unchanged: false };
    }),
  };
  const h = {
    server: {
      registerTool: (_name: string, _meta: unknown, fn: typeof handler) => {
        handler = fn;
      },
    },
    userId: "u1",
    role: "user",
    connectionId: "c1",
    clientName: "Claude",
    requestId: null,
    run: (_scope: unknown, fn: (a: Record<string, unknown>) => Promise<unknown>) => fn,
  } as unknown as RunToolHost;
  registerRailAcceptTools(h, { projectRuns } as never);
  return {
    call: (a: Record<string, unknown>) => handler!(a) as Promise<Record<string, unknown>>,
    projectRuns,
  };
}

describe("accept_rail_findings_by_rule", () => {
  const base = { project_id: PROJECT, base_version: 5, reason: "kept at 60 km/h" };

  it("accepts every finding of the rule with one reason in one save", async () => {
    const { call, projectRuns } = tool();
    const r = await call({ ...base, rules: [REC], scenario: "s2" });
    expect(projectRuns.railwayChecks).toHaveBeenCalledWith(expect.anything(), PROJECT, "s2", {
      from: 0,
      count: Number.MAX_SAFE_INTEGER,
    });
    expect(projectRuns.railwayEdit).toHaveBeenCalledTimes(1);
    const [actor, , ask, v] = projectRuns.railwayEdit.mock.calls[0]!;
    expect(actor).toMatchObject({ agent: { tool: "accept_rail_findings_by_rule" } });
    expect(v).toBe(5);
    expect(ask).toEqual({
      action: "accept_findings",
      scenario: "s2",
      findings: [
        { kind: "curve", track: 2, x: 20, y: 0, reason: "kept at 60 km/h" },
        { kind: "curve", track: 3, x: 30, y: 0, reason: "kept at 60 km/h" },
      ],
    });
    expect(r).toMatchObject({ accepted: 2, found: 2, by_rule: { [REC]: 2 }, saved: true, version: 6 });
  });

  it("counts without saving on a dry run, and saves nothing when none match", async () => {
    const { call, projectRuns } = tool();
    const dry = await call({ ...base, rules: ["curve_radius"], within: [36, 33, 36.5, 34], dry_run: true });
    expect(dry).toMatchObject({ found: 2, saved: false });
    const none = await call({ ...base, rules: ["platform_length"] });
    expect(none).toMatchObject({ found: 0, saved: false });
    expect(projectRuns.railwayEdit).not.toHaveBeenCalled();
  });

  it("refuses a railway saved since base_version, and a box turned around", async () => {
    const { call, projectRuns } = tool(7);
    await expect(call({ ...base, rules: [REC] })).rejects.toThrow(/version 7, not base_version 5/);
    await expect(call({ ...base, rules: [REC], within: [37, 33, 36, 34] })).rejects.toBeInstanceOf(
      RailToolError,
    );
    expect(projectRuns.railwayEdit).not.toHaveBeenCalled();
  });

  it("refuses more than it accepts in one call, and says when ground heights were missing", async () => {
    const many = Array.from({ length: MAX_ACCEPT_BY_RULE + 1 }, (_, k) => curve(k + 1, [36.3, 33.5]));
    const big = tool(5, many);
    await expect(big.call({ ...base, rules: [REC] })).rejects.toThrow(/5001 findings match, more than 5000/);
    expect(big.projectRuns.railwayEdit).not.toHaveBeenCalled();
    const partial = tool(5, FINDINGS, "tiles unavailable");
    const r = await partial.call({ ...base, rules: [REC], dry_run: true });
    expect(r.terrain).toMatch(/without ground heights: tiles unavailable; gradient findings may be missing/);
  });
});

describe("findingsByRule and a track's grouped tight curves", () => {
  const MANY = "rail.alignment.radius_below_minimum_many";
  const SQ = "rail.alignment.radius_below_minimum_squeezed";
  const grouped: RuleFinding[] = [
    { severity: "error", at: [36.3, 33.5], rule: "curve_radius", key: MANY },
    { ...curve(7, [36.3, 33.5], SQ, "info"), grouped: true },
    { ...curve(8, [36.4, 33.6], SQ, "info"), grouped: true },
  ];

  it("picks the grouped curves by the grouped error's key", () => {
    expect(findingsByRule(grouped, [MANY]).map((f) => [f.track, f.by])).toEqual([
      [7, MANY],
      [8, MANY],
    ]);
  });

  it("counts a grouped curve as an error for the severity filter", () => {
    expect(findingsByRule(grouped, [SQ], undefined, ["error"]).map((f) => f.track)).toEqual([7, 8]);
    expect(findingsByRule(grouped, [SQ], undefined, ["info"])).toEqual([]);
  });
});
