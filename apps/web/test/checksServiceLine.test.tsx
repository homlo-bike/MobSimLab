import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineState } from "../src/features/capacity/CapacityResults";
import { NotRunChecks } from "../src/features/capacity/NotRunChecks";
import { doneCommentFocus, pendingCommentFocus } from "../src/features/comments/focus";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { RailPanel } from "../src/features/railways/RailPanel";
import type { RailPanelActions, RailPanelProps } from "../src/features/railways/railPanelTypes";
import type { IssueView, Network, RailView } from "../src/features/railways/types";
import { CheckList } from "../src/shell/CheckList";
import { type CheckGroup, ChecksProvider, useCheckGroups } from "../src/shell/checks";

afterEach(() => {
  cleanup();
  const f = pendingCommentFocus();
  if (f) doneCommentFocus(f.n);
});

const line = (id: string, name: string, unplaced: number, trips: number) =>
  ({
    info: { id, name, bands: [] },
    planned: { unplaced, trips },
    sweep: [],
    sweeping: false,
  }) as unknown as LineState;

/**
 * The "trips could not run" checks opened nothing when chosen in Checks, from the railway tool or from the system
 * test: the check did not say which line it was about.
 */
describe("a check about trips that could not run", () => {
  it("from the system test opens its service line in the railway tool", () => {
    const onReopen = vi.fn();
    render(
      <ChecksProvider onReopen={onReopen}>
        <NotRunChecks lines={[line("line-7", "T1", 9, 14)]} />
        <CheckList />
      </ChecksProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /T1: 9 of 23 planned trips could not run/ }));
    expect(onReopen).toHaveBeenCalledWith("rail", undefined);
    expect(pendingCommentFocus()).toMatchObject({ type: "service-line", id: "line-7" });
  });

  it("from the railway tool opens its line, and still does once the tool is closed", () => {
    const net = emptyNetwork("regional_rail", [36.3, 33.5]);
    const t = newTrack(
      net,
      { type: "free", x: -400, y: 0 },
      { tracks: 1, level: "street", power: "auto", use: "running" },
    );
    const doc: Network = { ...net, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
    const issue = {
      severity: "error",
      text: "T1: 9 of 23 planned trips could not run. The line's report says why.",
      msg: null,
      at: null,
      ref_id: null,
      layer: 2,
      line: "line-7",
    } as IssueView;
    const view = {
      tracks: [],
      stations: [],
      switches: [],
      signals: [],
      street_running: [],
      level_crossings: [],
      counts: { errors: 0, warnings: 0 },
      issues: [],
    } as unknown as RailView;
    const props = {
      doc,
      view,
      tool: "select",
      // A track selected: its inspector, not the network's lists.
      sel: { id: doc.tracks[0]!.id },
      draft: null,
      extraIssues: [issue],
      actions: new Proxy({ local: (ll: [number, number]) => ll } as unknown as RailPanelActions, {
        get: (o, k) => (k in o ? (o as unknown as Record<string | symbol, unknown>)[k] : () => undefined),
      }),
    } as unknown as RailPanelProps;
    let groups: CheckGroup[] = [];
    const Read = () => {
      groups = useCheckGroups();
      return null;
    };
    const onReopen = vi.fn();
    const { rerender } = render(
      <ChecksProvider onReopen={onReopen}>
        <RailPanel {...props} />
        <Read />
      </ChecksProvider>,
    );
    const item = groups.find((g) => g.source === "rail")!.items.find((i) => i.text === issue.text)!;
    expect(item.serviceLine).toBe("line-7");
    // While the tool is open, the check opens the line there.
    item.onShow!();
    expect(pendingCommentFocus()).toMatchObject({ type: "service-line", id: "line-7" });
    doneCommentFocus(pendingCommentFocus()!.n);
    // The railway tool closed: its checks stay listed, and choosing this one opens the tool on the line.
    rerender(
      <ChecksProvider onReopen={onReopen}>
        <Read />
        <CheckList />
      </ChecksProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /T1: 9 of 23 planned trips could not run/ }));
    expect(onReopen).toHaveBeenCalledWith("rail", undefined);
    expect(pendingCommentFocus()).toMatchObject({ type: "service-line", id: "line-7" });
  });
});
