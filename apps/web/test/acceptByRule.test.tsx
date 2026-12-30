/**
 * Accepting every finding of one rule at once, with one reason, from the Checks list: across the whole railway or
 * only in the map's view (Syria plan B2).
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptableOfRule,
  acceptByRule,
  acceptGroupedCurves,
  groupedCurvesOf,
  TIGHT_CURVES_KEY,
} from "../src/features/railways/acceptByRule";
import type { IssueView, Network, Track } from "../src/features/railways/types";
import { type CheckItem, ChecksProvider, usePublishChecks } from "../src/shell/checks";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const REC = "rail.alignment.radius_below_recommended";

const track = (id: number) =>
  ({
    id,
    name: "",
    start: { type: "free", x: 0, y: 0 },
    end: { type: "free", x: 0, y: 100 },
    points: [],
    tracks: 1,
    level: "street",
  }) as unknown as Track;

const DOC: Network = {
  origin: [36.3, 33.5],
  mode: "regional_rail",
  stations: [],
  tracks: [track(1), track(2), track(3)],
  switches: [],
};

const curve = (t: number, at: [number, number], key = REC): IssueView => ({
  severity: "warning",
  text: `Curve on track ${t}`,
  msg: { key },
  at,
  ref_id: t,
  accept: { kind: "curve", track: t, x: t * 10, y: 0 },
});

const ISSUES: IssueView[] = [
  curve(1, [36.3, 33.5]),
  curve(2, [37.2, 35.1]),
  curve(3, [36.31, 33.51], "rail.alignment.radius_below_minimum"),
  // Already accepted: left as it is.
  { ...curve(3, [36.3, 33.5]), accepted: "earlier reason" },
  // Cannot be accepted.
  { severity: "warning", text: "No room", msg: { key: REC }, at: [36.3, 33.5], ref_id: 1 },
];

describe("accepting the findings of one rule", () => {
  it("picks the acceptable findings of the rule, in the box when one is given", () => {
    expect(acceptableOfRule(ISSUES, REC).map((a) => a.track)).toEqual([1, 2]);
    expect(acceptableOfRule(ISSUES, REC, [36, 33, 36.5, 34]).map((a) => a.track)).toEqual([1]);
    expect(acceptableOfRule(ISSUES, "rail.terrain.design_steep")).toEqual([]);
  });

  it("accepts them all with one reason as one change, and nothing without a reason", () => {
    const r = acceptByRule(DOC, ISSUES, REC, "  kept at 80 km/h ");
    expect(r.count).toBe(2);
    expect(r.doc.accepted).toEqual([
      { kind: "curve", track: 1, x: 10, y: 0, reason: "kept at 80 km/h" },
      { kind: "curve", track: 2, x: 20, y: 0, reason: "kept at 80 km/h" },
    ]);
    expect(acceptByRule(DOC, ISSUES, REC, "  ")).toEqual({ doc: DOC, count: 0 });
    expect(acceptByRule(DOC, ISSUES, REC, "x", [0, 0, 1, 1])).toEqual({ doc: DOC, count: 0 });
  });
});

function Tool({ items }: { items: CheckItem[] }) {
  usePublishChecks("rail", "Railway", items);
  return null;
}

describe("Accept all in the Checks list", () => {
  it("asks for one reason and accepts all of the rule, or those in the map view", () => {
    const run = vi.fn((_reason: string, inView: boolean) => (inView ? 0 : 2));
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <ChecksProvider>
          <Tool items={[{ severity: "warning", text: "Curve on track 1", acceptAll: { count: 2, run } }]} />
          <MessageConsole />
        </ChecksProvider>
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    fireEvent.click(screen.getByText("Curve on track 1"));
    const form = screen.getByTestId("check-accept-all");
    const all = within(form).getByRole("button", { name: "Accept all 2" });
    const inView = within(form).getByRole("button", { name: "Accept in view" });
    // No reason, no accept.
    expect((all as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("Shared reason"), {
      target: { value: "kept at 80 km/h" },
    });
    fireEvent.click(inView);
    expect(run).toHaveBeenLastCalledWith("kept at 80 km/h", true);
    expect(within(form).getByRole("status").textContent).toBe("None of them is in the map view.");
    fireEvent.click(all);
    expect(run).toHaveBeenLastCalledWith("kept at 80 km/h", false);
    expect(within(form).getByRole("status").textContent).toBe("");
  });
});

describe("a track's grouped error of many tight curves", () => {
  const SQ = "rail.alignment.radius_below_minimum_squeezed";
  const member = (t: number, at: [number, number]): IssueView => ({
    ...curve(t, at, SQ),
    accept: { kind: "curve", track: t, x: at[0] * 1000, y: at[1] * 1000 },
    severity: "info",
    grouped: true,
  });
  const issues: IssueView[] = [
    { severity: "error", text: "4 curves", msg: { key: TIGHT_CURVES_KEY }, at: [36.3, 33.5], ref_id: 1 },
    member(1, [36.3, 33.5]),
    member(1, [36.4, 33.6]),
    { ...member(1, [36.5, 33.7]), accepted: "earlier" },
    member(2, [36.3, 33.5]),
  ];

  it("lists the track's grouped curves not accepted yet, in the box when one is given", () => {
    expect(groupedCurvesOf(issues, 1)).toHaveLength(2);
    expect(groupedCurvesOf(issues, 1, [36.25, 33.45, 36.35, 33.55])).toHaveLength(1);
    expect(groupedCurvesOf(issues, 2)).toHaveLength(1);
  });

  it("accepts all of them with one reason in one change", () => {
    const r = acceptGroupedCurves(DOC, issues, 1, "  slow mountain line ");
    expect(r.count).toBe(2);
    expect(r.doc.accepted?.map((a) => a.reason)).toEqual(["slow mountain line", "slow mountain line"]);
    expect(acceptGroupedCurves(DOC, issues, 1, " ").count).toBe(0);
  });
});
