import { describe, expect, it } from "vitest";
import { railwayCheckPiece } from "../src/agents/rail.tools";
import type { RailwayChecked } from "../src/simulation/project-runs";

const signals = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, kind: "main" }));
const checks: RailwayChecked = {
  summary: { tracks: 40, stations: 6 },
  findings: [{ severity: "error", text: "Curve too tight", element: 3, at: null }],
  line_problems: [{ line: "S1", problem: "no route" }],
  terrain: null,
  catalogue: {
    turnouts: [{ id: "EW 190" }],
    slip_elements: [],
    trains: [{ id: "flirt" }],
    switches: [{ id: 1 }, { id: 2 }],
    signals,
    diamonds: [],
    yards: [],
    level_crossings: [{ id: "lc1-100-0", street: "Station Road" }],
  },
};

describe("check_railway in parts (#O92)", () => {
  it("gives everything by default, as before", () => {
    const r = railwayCheckPiece(checks, {});
    expect(Object.keys(r)).toEqual(["railway", "findings", "line_problems", "catalogue"]);
    expect(r.catalogue).toEqual(checks.catalogue);
    expect(r.next_from).toBeUndefined();
  });

  it("gives only the summary and the parts asked for", () => {
    const r = railwayCheckPiece(checks, { parts: ["findings"] });
    expect(r).toEqual({ railway: checks.summary, findings: checks.findings });
    const b = railwayCheckPiece(checks, { parts: ["builds_with", "switches"] });
    expect(b.catalogue).toEqual({
      turnouts: [{ id: "EW 190" }],
      slip_elements: [],
      trains: [{ id: "flirt" }],
      switches: [{ id: 1 }, { id: 2 }],
    });
  });

  it("reads the drawn signals in pieces, with the totals and where to go on", () => {
    const first = railwayCheckPiece(checks, { parts: ["signals"], count: 500 });
    expect((first.catalogue as { signals: unknown[] }).signals).toHaveLength(500);
    expect(first.totals).toEqual({ signals: 1200 });
    expect(first.next_from).toBe(500);
    const last = railwayCheckPiece(checks, { parts: ["signals"], from: 1000, count: 500 });
    expect((last.catalogue as { signals: { id: number }[] }).signals.map((s) => s.id)).toEqual(
      signals.slice(1000).map((s) => s.id),
    );
    expect(last.next_from).toBeUndefined();
  });

  it("gives the level crossings, and says when streets did not load", () => {
    const r = railwayCheckPiece(checks, { parts: ["level_crossings"] });
    expect(r.catalogue).toEqual({ level_crossings: [{ id: "lc1-100-0", street: "Station Road" }] });
    expect(r.streets).toBeUndefined();
    const missing = railwayCheckPiece({ ...checks, streets: "offline" }, { parts: ["findings"] });
    expect(missing.streets).toBe("checked without some streets, so level crossings may be missing: offline");
  });

  it("gives where the findings' piece is when they were read in pieces", () => {
    const paged: RailwayChecked = { ...checks, findings_page: { total: 3543, from: 1000, next_from: 2000 } };
    expect(railwayCheckPiece(paged, { parts: ["findings"] })).toEqual({
      railway: checks.summary,
      findings: checks.findings,
      findings_total: 3543,
      findings_from: 1000,
      findings_next_from: 2000,
    });
    expect(railwayCheckPiece({ ...checks, version: 2834 }, { parts: ["findings"] })).toMatchObject({
      railway_version: 2834,
    });
    const end: RailwayChecked = { ...checks, findings_page: { total: 3543, from: 3000 } };
    expect(railwayCheckPiece(end, { parts: ["findings"] })).not.toHaveProperty("findings_next_from");
  });
});
