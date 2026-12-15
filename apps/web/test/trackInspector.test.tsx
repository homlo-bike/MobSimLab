import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyNetwork, newTrack } from "../src/features/railways/doc";
import type { RailPanelActions, RailPanelProps } from "../src/features/railways/railPanelTypes";
import { TrackInspector } from "../src/features/railways/TrackInspector";
import type { Network, RailView, Switch } from "../src/features/railways/types";
import { consoleText, withConsole } from "./console";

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
    const box = screen.getByRole("checkbox", { name: /^Replaces an existing railway/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect((setDoc.mock.calls[0]![0] as Network).tracks[0]!.renews_existing).toBe(true);
  });

  it("sets whether a track is new or an existing railway kept, renewed or upgraded", () => {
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
    const { rerender } = render(<TrackInspector {...props} t={doc.tracks[0]!} />);
    const group = screen.getByRole("radiogroup", { name: "Construction" });
    expect(screen.getByRole("radio", { name: "New" }).getAttribute("aria-checked")).toBe("true");
    expect(group).toBeTruthy();
    for (const [label, how] of [
      ["Keep", "keep"],
      ["Renew", "renew"],
      ["Upgrade", "upgrade"],
      ["Abandoned", "abandoned"],
    ] as const) {
      fireEvent.click(screen.getByRole("radio", { name: label }));
      expect((setDoc.mock.lastCall![0] as Network).tracks[0]!.existing_track).toBe(how);
    }
    // An existing track lies on the existing line on purpose: the "replaces" box is not offered with it.
    const kept = { ...doc.tracks[0]!, existing_track: "keep" as const };
    rerender(<TrackInspector {...props} t={kept} />);
    expect(screen.getByText(/no construction cost/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /^Replaces an existing railway/ })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "New" }));
    expect((setDoc.mock.lastCall![0] as Network).tracks[0]!.existing_track).toBeUndefined();
  });

  describe("turnout swap when the mode changes", () => {
    const sw = (id: number, track: number, element: string): Switch => ({
      id,
      kind: "turnout",
      track,
      s: 50,
      element,
      side: 1,
      direction: 1,
      flip: false,
    });
    const start = (switches: Switch[]): Network => {
      const net = emptyNetwork("regional_rail", [8.6, 50.1]);
      const t = newTrack(
        net,
        { type: "free", x: -400, y: 0 },
        { tracks: 1, level: "street", power: "auto", use: "running" },
      );
      return { ...net, tracks: [{ ...t, end: { type: "free", x: 400, y: 0 } }], switches };
    };
    /** The inspector over a drawing that changes, with a view whose catalogue follows the tracks' modes. */
    function Harness({ initial, seen }: { initial: Network; seen: (d: Network) => void }) {
      const [doc, setDoc] = useState(initial);
      const modeOf = (m: string | null | undefined) => m ?? doc.mode;
      const view = {
        tracks: doc.tracks.map((x) => ({
          id: x.id,
          mode: modeOf(x.mode),
          levels: [],
          ramps: [],
          curves: [],
        })),
        stations: [],
        switches: [],
        issues: [],
        connections: [],
        params: { min_radius_m: 0 },
        modes: {
          regional_rail: {
            params: { default_turnout: "db-ew-300-1-9" },
            turnouts: [{ id: "db-ew-300-1-9", label: "DB EW 300-1:9" }],
          },
          ...(doc.tracks.some((x) => x.mode === "tram")
            ? {
                tram: {
                  params: { default_turnout: "tram-r50" },
                  turnouts: [{ id: "tram-r50", label: "Tram R 50" }],
                },
              }
            : {}),
        },
      } as unknown as RailView;
      const props = {
        doc,
        view,
        sel: null,
        actions: {
          setDoc: (d: Network) => {
            seen(d);
            setDoc(d);
          },
        },
      } as unknown as RailPanelProps;
      return <TrackInspector {...props} t={doc.tracks[0]!} />;
    }

    it("offers the new mode's default turnout and replaces only after the planner confirms", () => {
      const initial = start([sw(10, 1, "db-ew-300-1-9"), sw(11, 1, "tram-r50"), sw(12, 99, "db-ew-300-1-9")]);
      initial.switches[2]!.track = 99;
      const docs: Network[] = [];
      render(withConsole(<Harness initial={initial} seen={(d) => docs.push(d)} />));
      fireEvent.change(screen.getByRole("combobox", { name: "Railway system" }), {
        target: { value: "tram" },
      });
      expect(consoleText()).toContain("is now Tram");
      expect(consoleText()).toContain("Tram R 50");
      expect(consoleText()).toContain(": 1.");
      // Changing the mode alone keeps every element.
      expect(docs.at(-1)!.switches.map((w) => w.element)).toEqual([
        "db-ew-300-1-9",
        "tram-r50",
        "db-ew-300-1-9",
      ]);
      act(() => fireEvent.click(screen.getByRole("button", { name: /Replace with the default/ })));
      // Only the switch on this track that was not the default changed.
      expect(docs.at(-1)!.switches.map((w) => w.element)).toEqual(["tram-r50", "tram-r50", "db-ew-300-1-9"]);
      expect(consoleText()).toContain("turnouts and crossovers replaced with Tram R 50");
      expect(screen.queryByRole("button", { name: /Replace with the default/ })).toBeNull();
    });

    it("keeps the turnouts when the planner declines", () => {
      const docs: Network[] = [];
      render(
        withConsole(<Harness initial={start([sw(10, 1, "db-ew-300-1-9")])} seen={(d) => docs.push(d)} />),
      );
      fireEvent.change(screen.getByRole("combobox", { name: "Railway system" }), {
        target: { value: "tram" },
      });
      act(() => fireEvent.click(screen.getByRole("button", { name: /Keep as they are/ })));
      expect(docs.at(-1)!.switches[0]!.element).toBe("db-ew-300-1-9");
      expect(screen.queryByRole("button", { name: /Replace with the default/ })).toBeNull();
    });

    it("offers nothing when every turnout already is the new default", () => {
      render(withConsole(<Harness initial={start([sw(10, 1, "tram-r50")])} seen={() => {}} />));
      fireEvent.change(screen.getByRole("combobox", { name: "Railway system" }), {
        target: { value: "tram" },
      });
      expect(consoleText()).not.toContain("is now");
    });
  });
});
