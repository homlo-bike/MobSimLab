import { describe, expect, it } from "vitest";
import { changeCheck } from "../src/server/rail-edit/changeCheck";
import type { RailView } from "../src/features/railways/types";

type Issue = RailView["issues"][number];
type Sw = RailView["switches"][number];

const issue = (
  severity: Issue["severity"],
  key: string,
  ref: number,
  at: [number, number],
  extra = {},
): Issue => ({
  severity,
  text: key,
  msg: { key, args: {} } as Issue["msg"],
  at,
  ref_id: ref,
  ...extra,
});
const sw = (id: number, track: number, s0: number): Sw => ({ id, track, s0, s1: s0 + 30 }) as Sw;
const view = (issues: Issue[], switches: Sw[] = []): RailView =>
  ({ issues, switches }) as unknown as RailView;

describe("changeCheck: what a railway change does to the checks", () => {
  it("counts errors and warnings before and after, and names the errors added and the rules that change", () => {
    const before = view(
      [
        issue("error", "rail.alignment.radius_below_minimum", 3, [36.1, 33.1]),
        issue("error", "rail.alignment.radius_below_minimum", 3, [36.2, 33.1]),
        issue("warning", "rail.alignment.radius_below_recommended", 4, [36.3, 33.1]),
        // Accepted findings and passes are not open findings.
        issue("warning", "rail.alignment.radius_below_recommended", 4, [36.4, 33.1], { accepted: "slow" }),
        issue("ok", "rail.ok", 4, [36.4, 33.1]),
      ],
      [sw(1, 3, 100), sw(2, 3, 500), sw(3, 4, 50)],
    );
    const after = view(
      [
        issue("error", "rail.alignment.radius_below_minimum", 3, [36.2, 33.1]),
        issue("error", "rail.switch.on_curve", 3, [36.25, 33.1]),
        issue("warning", "rail.alignment.radius_below_recommended", 4, [36.3, 33.1]),
      ],
      [sw(1, 3, 100.4), sw(2, 3, 520)],
    );
    const c = changeCheck(before, after);
    expect(c).toMatchObject({
      errors_before: 2,
      errors_after: 2,
      warnings_before: 1,
      warnings_after: 1,
      new_errors_total: 1,
      errors_gone: 1,
      adds_no_errors: false,
      switches_removed: [3],
    });
    expect(c.new_errors).toHaveLength(1);
    expect(c.new_errors[0]).toMatchObject({ element: 3, at: [36.25, 33.1] });
    expect(c.changed_rules).toEqual([
      expect.objectContaining({
        message: "rail.alignment.radius_below_minimum",
        severity: "error",
        before: 2,
        after: 1,
      }),
      expect.objectContaining({ message: "rail.switch.on_curve", severity: "error", before: 0, after: 1 }),
    ]);
    // Switch 1 moved 0.4 m (built in the same place); switch 2 moved 20 m along its track.
    expect(c.switches_moved).toEqual([
      { id: 2, track_before: 3, track_after: 3, s_before: 500, s_after: 520 },
    ]);
  });

  it("treats a railway that did not exist before as having no findings", () => {
    const c = changeCheck(null, view([issue("error", "rail.platform.short", 1, [36, 33])]));
    expect(c).toMatchObject({
      errors_before: 0,
      errors_after: 1,
      new_errors_total: 1,
      adds_no_errors: false,
    });
  });

  it("counts an error whose point moves with its track as the same error, not one gone and one new", () => {
    const k = "rail.alignment.radius_below_minimum";
    const before = view([issue("error", k, 7, [36.1, 33.1]), issue("error", k, 7, [36.5, 33.1])]);
    // The first curve moved 30 m along with an eased corner; the second is gone.
    const after = view([issue("error", k, 7, [36.1003, 33.1])]);
    expect(changeCheck(before, after)).toMatchObject({
      new_errors_total: 0,
      errors_gone: 1,
      adds_no_errors: true,
    });
    // Another element's error of the same rule is new.
    const other = view([issue("error", k, 7, [36.1003, 33.1]), issue("error", k, 8, [36.1, 33.1])]);
    expect(changeCheck(before, other)).toMatchObject({ new_errors_total: 1, errors_gone: 1 });
  });

  it("finds no new errors when the same finding repeats in the same place", () => {
    const e = issue("error", "rail.track.clearance", 5, [36, 33]);
    const c = changeCheck(view([e, e]), view([e, e]));
    expect(c).toMatchObject({ new_errors_total: 0, errors_gone: 0, adds_no_errors: true, changed_rules: [] });
  });
});
