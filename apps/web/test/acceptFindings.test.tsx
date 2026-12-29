import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AcceptFindings } from "../src/features/railways/AcceptFindings";
import { acceptFinding, withdrawFinding } from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import type { IssueView, Network, Track } from "../src/features/railways/types";
import * as wasm from "../src/wasm/rail-design/rail_design_wasm.js";

beforeAll(async () => {
  const file = resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm");
  await wasm.default({ module_or_path: readFileSync(file) });
});
afterEach(cleanup);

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
  return { origin: [7, 50.9], mode: "metro", stations: [], tracks: [track], switches: [] };
}

describe("accepting findings one by one", () => {
  it("turns an accepted tight curve into information that no longer counts as an error", async () => {
    const e = await loadRailEngine();
    const doc = tight();
    const before = e.build(doc, null);
    const curves = before.issues.filter((i) => i.accept?.kind === "curve");
    expect(curves.length).toBeGreaterThan(0);
    expect(before.counts.errors).toBeGreaterThan(0);
    const first = curves.find((i) => i.severity === "error")!;
    const accepted = acceptFinding(doc, first.accept!, "Existing curve at the river bridge");
    const after = e.build(accepted, null);
    expect(after.counts.errors).toBe(before.counts.errors - 1);
    const kept = after.issues.find((i) => i.accepted !== undefined)!;
    expect(kept.severity).toBe("info");
    expect(kept.accepted).toBe("Existing curve at the river bridge");
    // Withdrawn, it counts again, and the drawing holds no list of acceptances any more.
    const back = withdrawFinding(accepted, kept.accept!);
    expect(back.accepted).toBeUndefined();
    expect(e.build(back, null).counts.errors).toBe(before.counts.errors);
    e.dispose();
  });

  it("replaces an earlier reason for the same finding and forgets tracks that are gone", () => {
    const doc: Network = {
      ...tight(),
      accepted: [
        { kind: "curve", track: 1, x: 100, y: 0, reason: "old" },
        { kind: "curve", track: 9, x: 0, y: 0, reason: "track deleted since" },
        { kind: "gradient", track: 1, x: 100, y: 0, reason: "terrain beside a cutting" },
      ],
    };
    const next = acceptFinding(doc, { kind: "curve", track: 1, x: 101, y: 0 }, "new");
    expect(next.accepted?.map((a) => a.reason)).toEqual(["terrain beside a cutting", "new"]);
  });

  it("keeps a switch's acceptance while the switch is drawn, and forgets it once it is gone", () => {
    const junction = { kind: "switch", track: 5, x: 50, y: 0 } as const;
    const withSwitch: Network = {
      ...tight(),
      switches: [
        { id: 5, kind: "turnout", track: 1, s: 50, element: "e", side: 1, direction: 1, flip: false },
      ],
    };
    const doc = acceptFinding(withSwitch, junction, "kept on the curve");
    // Not a track id, yet kept; the same switch found again takes the new reason.
    const again = acceptFinding(doc, { ...junction, x: 90 }, "again");
    expect(again.accepted?.map((a) => a.reason)).toEqual(["again"]);
    // A curve finding of track 5 is not the switch's.
    expect(acceptFinding(doc, { ...junction, kind: "curve", track: 1 }, "curve").accepted).toHaveLength(2);
    // Once the switch is deleted, the next acceptance drops it.
    const gone = acceptFinding({ ...doc, switches: [] }, { kind: "curve", track: 1, x: 0, y: 0 }, "c");
    expect(gone.accepted?.map((a) => a.kind)).toEqual(["curve"]);
  });

  it("keeps a bay track's acceptance apart from the next connection point's", () => {
    const bay = { kind: "station_tracks", track: 1, x: 0, y: 0 } as const;
    const doc = acceptFinding(tight(), bay, "bay platform");
    // The same end found again is the same finding; an end moved to the next station track is another one.
    expect(acceptFinding(doc, { ...bay, x: 0.4 }, "again").accepted).toHaveLength(1);
    expect(acceptFinding(doc, { ...bay, y: 4.5 }, "other track").accepted).toHaveLength(2);
    expect(withdrawFinding(doc, bay).accepted).toBeUndefined();
  });

  it("asks for a reason before accepting, and offers to withdraw", () => {
    const doc = tight();
    const issue: IssueView = {
      severity: "error",
      text: "Curve radius 40 m is below the 300 m minimum for 80 km/h.",
      at: [7, 50.9],
      ref_id: 1,
      accept: { kind: "curve", track: 1, x: 100, y: 0 },
    };
    const setDoc = vi.fn();
    const { rerender } = render(<AcceptFindings doc={doc} issues={[issue]} setDoc={setDoc} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    const accept = screen.getByRole("button", { name: "Accept" }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: " As built in 1908 " } });
    fireEvent.click(accept);
    expect(setDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        accepted: [{ kind: "curve", track: 1, x: 100, y: 0, reason: "As built in 1908" }],
      }),
    );
    const accepted = setDoc.mock.lastCall![0] as Network;
    rerender(
      <AcceptFindings
        doc={accepted}
        issues={[{ ...issue, severity: "info", accepted: "As built in 1908" }]}
        setDoc={setDoc}
      />,
    );
    expect(screen.getByText("Accepted: As built in 1908")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect((setDoc.mock.lastCall![0] as Network).accepted).toBeUndefined();
  });

  it("shows nothing for a track without such findings", () => {
    const { container } = render(
      <AcceptFindings
        doc={tight()}
        issues={[{ severity: "warning", text: "Open end", at: null, ref_id: 1 }]}
        setDoc={() => undefined}
      />,
    );
    expect(container.textContent).toBe("");
  });
});
