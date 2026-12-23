import { cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixes = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../src/features/railways/railFixes", async (orig) => {
  const real = await orig<typeof import("../src/features/railways/railFixes")>();
  return {
    ...real,
    railIssueFix: (...args: Parameters<typeof real.railIssueFix>) => {
      fixes.calls++;
      return real.railIssueFix(...args);
    },
  };
});

import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import { RailPanel } from "../src/features/railways/RailPanel";
import type { RailPanelActions, RailPanelProps } from "../src/features/railways/railPanelTypes";
import type { IssueView, Network, RailView } from "../src/features/railways/types";
import { useRailPublish } from "../src/features/railways/useRailPublish";

afterEach(cleanup);

/**
 * Phone crash, 23 Dec 2026: the Checks list worked out every finding's fix again on every render of the panel. With
 * the 3,535 findings of the Syria railway that made hundreds of MB a minute, and a phone browser closed the tab.
 */
describe("railway panel checks", () => {
  it("works out the fixes again only when the findings or the drawing change", () => {
    const net = emptyNetwork("regional_rail", [36.3, 33.5]);
    const t = newTrack(
      net,
      { type: "free", x: -400, y: 0 },
      { tracks: 1, level: "street", power: "auto", use: "running" },
    );
    const doc: Network = { ...net, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
    const issues = Array.from(
      { length: 50 },
      (_, k): IssueView =>
        ({
          severity: "warning",
          text: `finding ${k}`,
          ref_id: doc.tracks[0]!.id,
          at: [36.3, 33.5],
          msg: { key: "rail.check.radius", args: {} },
        }) as unknown as IssueView,
    );
    const view = {
      tracks: [],
      stations: [],
      switches: [],
      signals: [],
      street_running: [],
      level_crossings: [],
      counts: { errors: 0, warnings: 50 },
      issues,
    } as unknown as RailView;
    const local = (ll: [number, number]): [number, number] => [ll[0], ll[1]];
    const props = (over: Partial<RailPanelProps> = {}) =>
      ({
        doc,
        view,
        tool: "select",
        // A track selected: its inspector, not the network's lists.
        sel: { id: doc.tracks[0]!.id },
        draft: null,
        actions: new Proxy({ local } as unknown as RailPanelActions, {
          get: (o, k) => (k in o ? (o as unknown as Record<string | symbol, unknown>)[k] : () => undefined),
        }),
        ...over,
      }) as unknown as RailPanelProps;
    // As the editor gives them: the network checks of `useRailPublish`, a list made on its render.
    const { result: publish, rerender: renderPublish } = renderHook(() =>
      useRailPublish({
        engine: { current: null },
        doc,
        post: () => undefined,
        source: "rail",
      } as unknown as Parameters<typeof useRailPublish>[0]),
    );
    const extra = () => {
      renderPublish();
      return { extraIssues: publish.current.networkIssues } as Partial<RailPanelProps>;
    };
    const { rerender } = render(<RailPanel {...props(extra())} />);
    const first = fixes.calls;
    expect(first).toBeGreaterThanOrEqual(issues.length);
    // Re-rendered with the same findings and drawing (new actions object, as the editor makes on every render).
    rerender(<RailPanel {...props(extra())} />);
    rerender(
      <RailPanel
        {...props({ ...extra(), sel: { id: doc.tracks[0]!.id, pi: 0 } } as Partial<RailPanelProps>)}
      />,
    );
    expect(fixes.calls).toBe(first);
    // New findings: worked out again.
    rerender(
      <RailPanel {...props({ ...extra(), view: { ...view, issues: issues.slice(1) } as RailView })} />,
    );
    expect(fixes.calls).toBeGreaterThan(first);
  });
});
