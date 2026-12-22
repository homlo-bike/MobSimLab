import type { MutableRefObject } from "react";
import type { NewStationOpts, NewSwitchOpts, NewTrackOpts, RailTool } from "./railPanelTypes";
import type { Anchor, ConnectionView, Network, RailView, SignalView, Track } from "./types";

/** The selected element, and the selected point of a track. */
export interface Selection {
  id: number;
  pi?: number;
  /** A free end of the track picked as its first or last point (its level can be set). */
  end?: "start" | "end";
  /** More tracks or stations Shift-clicked into the selection, of the same kind as `id`. */
  more?: number[];
}

/**
 * Purpose: Shift-click on `ref`: add it to the selection, or take it out if it is in. Only tracks with tracks and
 * stations with stations; anything else, or an element of another kind, becomes the selection on its own.
 */
export function toggleInSelection(
  doc: { tracks: { id: number }[]; stations: { id: number }[] },
  sel: Selection | null,
  ref: number,
): Selection | null {
  if (!sel) return { id: ref };
  const kindOf = (id: number) =>
    doc.tracks.some((x) => x.id === id) ? "track" : doc.stations.some((x) => x.id === id) ? "station" : null;
  const kind = kindOf(sel.id);
  if (!kind || kindOf(ref) !== kind) return { id: ref };
  const ids = [sel.id, ...(sel.more ?? [])];
  const next = ids.includes(ref) ? ids.filter((x) => x !== ref) : [...ids, ref];
  if (!next.length) return null;
  const [id, ...more] = next;
  return more.length ? { id: id!, more } : { id: id! };
}

/** A turnout the Turnout tool placed, and the track it sits on: its branch is drawn next. */
export type Branch = { switch: number; track: number };

/**
 * Purpose: whether the track being drawn is the branch of a turnout the Turnout tool just placed,
 * with no point yet: the drawing then says so, a click back on the turnout's track puts the turnout
 * there instead, and Escape removes it (Damascus test, B097; Syria test, turnout 12 on track 9).
 * Inputs: the track being drawn and the last turnout the tool placed. Output: that turnout, or null.
 */
export function branching(draft: Track | null, branch: Branch | null): Branch | null {
  return draft && !draft.points.length ? branchDraft(draft, branch) : null;
}

/**
 * Purpose: whether the track being drawn leaves the turnout the Turnout tool just placed, with or without points
 * yet: dropping it leaves that turnout without a branch.
 * Inputs: the track being drawn and the last turnout the tool placed. Output: that turnout, or null.
 */
export function branchDraft(draft: Track | null, branch: Branch | null): Branch | null {
  if (!draft || !branch) return null;
  return draft.start.type === "switch" && draft.start.switch === branch.switch ? branch : null;
}

/**
 * Purpose: the drawing without the turnout `id` when no track starts or ends on it: a new turnout whose branch was
 * left undrawn is removed again, as a turnout without a diverging track leads nowhere (Syria test, turnout 12 on
 * track 9; Homlo, 22 Dec 2026).
 * Inputs: the drawing and the turnout's id. Output: the drawing without it, or the same drawing when a track uses it.
 */
export function withoutBranchless(doc: Network, id: number): Network {
  const used = doc.tracks.some((t) => [t.start, t.end].some((a) => a?.type === "switch" && a.switch === id));
  if (used || !doc.switches.some((x) => x.id === id)) return doc;
  return { ...doc, switches: doc.switches.filter((x) => x.id !== id) };
}

/** The point under the cursor while drawing, and the connection there. */
export type Cursor = { at: [number, number]; conn: ConnectionView | null };

/** The editor's latest state, for map and keyboard handlers registered once. */
export interface EditorState {
  tool: RailTool;
  doc: Network | null;
  draft: Track | null;
  sel: Selection | null;
  trackOpts: NewTrackOpts;
  stationOpts: NewStationOpts;
  switchOpts: NewSwitchOpts;
  view: RailView | null;
  cursor: Cursor | null;
  picking: string | null;
  /** Stations closer than this share a name, m (`analysis.station_grouping_m`). */
  stationGroupingM: number;
}

/** What is being dragged on the map. */
export type Dragging =
  | { kind: "station"; id: number; dx: number; dy: number }
  /** `offset` is null until the engine has said where on its track the switch was taken hold of. */
  | { kind: "switch"; id: number; track: number; offset: number | null }
  | { kind: "signal"; id: number }
  | { kind: "changeover"; id: number; dx: number; dy: number }
  /** A corner point of a track, added where the selected track was taken hold of (B071). */
  | { kind: "point"; id: number; index: number }
  | { kind: "end" }
  | null;

export type LatestRef = MutableRefObject<EditorState>;
export type DraggingRef = MutableRefObject<Dragging>;

/** Purpose: the drawn signals of a view (generated and the planner's), or none before a build. */
export const sigs = (v: RailView | null | undefined): SignalView[] => v?.signals ?? [];

/**
 * Purpose: whether two anchors are the same connection, whatever order their fields are written in. A saved
 * drawing comes back from the database with its fields in another order than the engine writes them, and an
 * anchor made here in yet another: compared as text they never matched, so a track did not know its own
 * start (no lead out of it, and a click near a new turnout ended the branch on the leg it had started from;
 * Syria test run, B037).
 */
export const sameAnchor = (a: Anchor, b: Anchor): boolean => {
  if (a.type === "station" && b.type === "station")
    return (
      a.station === b.station &&
      a.end === b.end &&
      a.tracks.length === b.tracks.length &&
      a.tracks.every((t, i) => t === b.tracks[i])
    );
  if (a.type === "switch" && b.type === "switch") return a.switch === b.switch && a.leg === b.leg;
  if (a.type === "free" && b.type === "free")
    return a.x === b.x && a.y === b.y && (a.level ?? null) === (b.level ?? null);
  return false;
};

/**
 * Purpose: the level the next points of a track being drawn get: the draft's level, which starts at the level of
 * where the track began and changes with + / − or the panel's level buttons. (Taking the last point's level made
 * + / − work only before the first point.)
 */
export function draftLevel(t: Track) {
  return t.level;
}
