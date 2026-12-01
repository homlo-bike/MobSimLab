import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import type { RailPanelActions, RailPanelProps } from "../src/features/railways/railPanelTypes";
import { TrackInspector } from "../src/features/railways/TrackInspector";
import type { Network, RailView } from "../src/features/railways/types";

afterEach(cleanup);

describe("track inspector", () => {
  it("marks a track as renewing the existing railway it lies on", () => {
    const net = emptyNetwork("regional_rail", [36.3, 33.5]);
    const t = newTrack(
      net,
      { type: "free", x: -400, y: 0 },
      { tracks: 1, level: "street", power: "auto", use: "running" },
    );
    const doc: Network = { ...net, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }] };
    const setDoc = vi.fn();
    const props = {
      doc,
      view: { tracks: [], stations: [], switches: [], issues: [] } as unknown as RailView,
      sel: null,
      actions: { setDoc } as unknown as RailPanelActions,
    } as unknown as RailPanelProps;
    render(<TrackInspector {...props} t={doc.tracks[0]!} />);
    const box = screen.getByRole("checkbox", { name: /^Renews an existing railway/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect((setDoc.mock.calls[0]![0] as Network).tracks[0]!.renews_existing).toBe(true);
  });
});
