/**
 * The Checks list puts the checks that cost planned trips first, under "Fix next", costliest first and across every
 * tool, each once; choosing one about a service line opens the line in its tool (Takt comparison, idea 1).
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { doneCommentFocus, pendingCommentFocus } from "../src/features/comments/focus";
import { NotRunChecks } from "../src/features/capacity/NotRunChecks";
import type { LineState } from "../src/features/capacity/CapacityResults";
import { placeOfElement } from "../src/features/railways/railMapMoves";
import type { RailView } from "../src/features/railways/types";
import { FIX_NEXT_MAX, rankByTripsLost } from "../src/shell/CheckList";
import { type CheckGroup, type CheckItem, ChecksProvider, usePublishChecks } from "../src/shell/checks";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function Tool({ source, items }: { source: string; items: CheckItem[] }) {
  usePublishChecks(source, source, items);
  return null;
}

const group = (source: string, items: CheckItem[]): CheckGroup => ({
  source,
  label: source,
  items,
  live: true,
});

describe("ranking the checks by trips lost", () => {
  it("lists only errors and warnings that cost trips, costliest first, then errors, tools and text", () => {
    const a = { severity: "warning" as const, text: "B: 9 trips held at Hijaz", tripsLost: 9 };
    const b = { severity: "error" as const, text: "T1: 12 of 96 trips could not run", tripsLost: 12 };
    const c = { severity: "error" as const, text: "A: 9 trips could not run", tripsLost: 9 };
    const ranked = rankByTripsLost([
      group("Railway", [
        a,
        b,
        { severity: "error", text: "Curve too tight" },
        { severity: "info", text: "Accepted", tripsLost: 50 },
      ]),
      group("System test", [c]),
    ]);
    expect(ranked.map((r) => r.item.text)).toEqual([b.text, c.text, a.text]);
  });

  it("lists a line's lost trips once when two tools report them", () => {
    const ranked = rankByTripsLost([
      group("Railway", [
        { severity: "error", text: "T1: 8 of 40 (publish)", tripsLost: 8, serviceLine: "t1" },
      ]),
      group("System test", [
        { severity: "error", text: "T1: 9 of 40 (test)", tripsLost: 9, serviceLine: "t1" },
      ]),
    ]);
    expect(ranked.map((r) => r.item.text)).toEqual(["T1: 9 of 40 (test)"]);
  });

  it("keeps at most a handful", () => {
    const items = Array.from({ length: FIX_NEXT_MAX + 3 }, (_, k) => ({
      severity: "error" as const,
      text: `Line ${k}`,
      tripsLost: k + 1,
    }));
    const ranked = rankByTripsLost([group("Railway", items)]);
    expect(ranked).toHaveLength(FIX_NEXT_MAX);
    expect(ranked[0]!.item.tripsLost).toBe(FIX_NEXT_MAX + 3);
  });
});

describe("Fix next in the Checks tab", () => {
  it("shows the costliest checks first, once each, and opens the line a check is about", () => {
    const open = vi.fn();
    const lines = [
      { info: { id: "t1", name: "T1" }, planned: { unplaced: 4, trips: 92 }, sweep: [], sweeping: false },
      { info: { id: "t2", name: "T2" }, planned: { unplaced: 20, trips: 76 }, sweep: [], sweeping: false },
    ] as unknown as LineState[];
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <ChecksProvider onReopen={open}>
          <Tool
            source="Railway"
            items={[
              { severity: "error", text: "Curve radius 120 m is below the 150 m minimum." },
              { severity: "warning", text: "12 trips held at Hijaz.", tripsLost: 12, onShow: () => {} },
            ]}
          />
          <NotRunChecks lines={lines} />
          <MessageConsole />
        </ChecksProvider>
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    const next = screen.getByRole("region", { name: "Fix next" });
    const rows = within(next)
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("T2: 20 of 96");
    expect(rows[0]).toContain("Trips lost: 20");
    expect(rows[1]).toContain("12 trips held at Hijaz.");
    expect(rows[2]).toContain("T1: 4 of 96");
    // Each check shows once: the ranked ones leave their tool's list.
    const railway = screen.getByRole("region", { name: "Railway" });
    expect(within(railway).queryByText(/held at Hijaz/)).toBeNull();
    expect(within(railway).getByText(/Curve radius/)).toBeTruthy();
    // A system test's line opens in the railway tool.
    fireEvent.click(within(next).getByText(/T2: 20 of 96/));
    expect(open).toHaveBeenCalledWith("rail", undefined);
    expect(pendingCommentFocus()).toMatchObject({ type: "service-line", id: "t2" });
    doneCommentFocus(pendingCommentFocus()!.n);
  });

  it("is not shown when no check costs trips", () => {
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <ChecksProvider>
          <Tool source="Railway" items={[{ severity: "warning", text: "Open track end." }]} />
          <MessageConsole />
        </ChecksProvider>
      </MessageConsoleProvider>,
    );
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    expect(screen.queryByRole("region", { name: "Fix next" })).toBeNull();
    expect(screen.getByText("Open track end.")).toBeTruthy();
  });
});

describe("Fix next of a closed tool", () => {
  it("says the check is as when the tool was last open", () => {
    function Closing({ open }: { open: boolean }) {
      return open ? (
        <Tool source="Railway" items={[{ severity: "error", text: "T1 lost", tripsLost: 3 }]} />
      ) : null;
    }
    const tree = (open: boolean) => (
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <ChecksProvider>
          <Closing open={open} />
          <MessageConsole />
        </ChecksProvider>
      </MessageConsoleProvider>
    );
    const { rerender } = render(tree(true));
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    expect(
      within(screen.getByRole("region", { name: "Fix next" })).getByRole("listitem").textContent,
    ).not.toContain("as when last open");
    rerender(tree(false));
    expect(
      within(screen.getByRole("region", { name: "Fix next" })).getByRole("listitem").textContent,
    ).toContain("as when last open");
  });
});

describe("showing a check about a switch", () => {
  it("finds the switch's place on its track when the check has none", () => {
    const view = {
      stations: [],
      tracks: [
        {
          id: 1,
          centre: [
            [36.0, 33.0],
            [36.01, 33.0],
          ],
        },
      ],
      switches: [{ id: 7, track: 1, s0: 0 }],
    } as unknown as RailView;
    expect(placeOfElement(view, 7)).toEqual([36.0, 33.0]);
    expect(placeOfElement(view, 1)).toEqual([36.01, 33.0]);
    expect(placeOfElement(view, 99)).toBeNull();
  });
});
