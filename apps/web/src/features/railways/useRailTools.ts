import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { tNow } from "../../i18n/i18n";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import type { ConsoleKind } from "../../shell/messageConsole";
import { autoLeads, type LeadRule, type LocalConnection, newTrack, turnoutFacingBranch } from "./doc";
import {
  type Branch,
  branchDraft,
  type Cursor,
  type EditorState,
  sameAnchor,
  type Selection,
  withoutBranchless,
} from "./editorState";
import { useSelectCursor } from "./IssuePopover";
import { mergeAtFreeEnds, mergeTurnout } from "./merges";
import { parallelCorners } from "./parallelBranch";
import { inHand } from "./railEditorDefaults";
import type { RailTool } from "./RailPanel";
import { addLine, removeLine } from "./serviceLines";
import { joinAtFreeEnds } from "./trackEnds";
import { editViewOf, joinSelected, remapSlips, type TrackEditResult } from "./trackEdit";
import type { Anchor, CrossingView, IssueView, Network, RailMode, RailView, Track } from "./types";

/** Purpose: the tool in hand, kept for the editor that opens next on this project (undo, redo; see `inHand`). */
export function useToolInHand(optsKey: string | undefined) {
  // The tool opens with Select and move in hand, as every Create tool does, so a stray click on the map places
  // nothing (Syria test, B075).
  const [tool, setTool] = useState<RailTool>(() => {
    // Split is used once, so it does not come back with the editor.
    const kept = optsKey ? inHand.get(optsKey)?.tool : undefined;
    return kept && kept !== "split" ? kept : "select";
  });
  // Whether this editor takes over from one just closed by undo or redo (see `inHand`).
  const resumed = useRef(!!optsKey && inHand.has(optsKey));
  useEffect(() => {
    if (!optsKey) return;
    const kept: { tool: RailTool; open: number; mode?: RailMode } = inHand.get(optsKey) ?? {
      tool: "select",
      open: 0,
    };
    kept.open++;
    inHand.set(optsKey, kept);
    return () => {
      kept.open--;
      // Undo closes this editor and opens the next in one go; only a drawing nobody shows any more is forgotten.
      setTimeout(() => {
        if (kept.open === 0 && inHand.get(optsKey) === kept) inHand.delete(optsKey);
      }, 0);
    };
  }, [optsKey]);
  useEffect(() => {
    const kept = optsKey ? inHand.get(optsKey) : undefined;
    // The line tool works on the line being picked, which the next editor does not know.
    if (kept) kept.tool = tool === "line" ? "select" : tool;
  }, [optsKey, tool]);
  return { tool, setTool, resumed };
}

/**
 * Purpose: what the tools do: start and finish a track, edit tracks (and move slips after a split or join), show
 * the issues of a marker, change tool, Join, and the service line tool.
 */
export function useRailTools({
  map,
  tool,
  setTool,
  doc,
  view,
  sel,
  picking,
  setPicking,
  latest,
  local,
  lastView,
  connLocal,
  minLead,
  setDoc,
  setDraft,
  setSel,
  setCursor,
  setNote,
  say,
  pendingStub,
  setAfterHint,
}: {
  map: MapLibreMap | null;
  tool: RailTool;
  setTool: Dispatch<SetStateAction<RailTool>>;
  doc: Network | null;
  view: RailView | null;
  sel: Selection | null;
  picking: string | null;
  setPicking: Dispatch<SetStateAction<string | null>>;
  latest: MutableRefObject<EditorState>;
  local: (ll: [number, number]) => [number, number];
  lastView: MutableRefObject<RailView | null>;
  connLocal: (a: Anchor) => LocalConnection | null;
  minLead: LeadRule;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  setDraft: Dispatch<SetStateAction<Track | null>>;
  setSel: Dispatch<SetStateAction<Selection | null>>;
  setCursor: Dispatch<SetStateAction<Cursor | null>>;
  setNote: (text: string | null, kind?: ConsoleKind) => void;
  say: (m: string, kind?: "warning" | "error") => void;
  pendingStub: MutableRefObject<{ draft: number; track: number } | null>;
  setAfterHint: Dispatch<SetStateAction<{ text: string } | null>>;
}) {
  // Catalogue trains the project does not use (Project preferences → Vehicles).
  const vehiclesOff = useVehiclesOff();
  // The errors and warnings whose marker was clicked, and where.
  const [issuesAt, setIssuesAt] = useState<{ issues: IssueView[]; at: { x: number; y: number } } | null>(
    null,
  );
  // Slips name the crossing they sit in, and a crossing's id names its tracks: after a split, a join or two single
  // tracks, each slip goes to the crossing at its place once the next build is back.
  const slipsBefore = useRef<CrossingView[] | null>(null);
  const editTracks = useCallback(
    (r: TrackEditResult, done: (ids: number[]) => string) => {
      if ("error" in r) return say(tNow(r.error));
      const v = latest.current.view;
      if (r.doc.slips?.length && v) slipsBefore.current = v.crossings;
      setDoc(r.doc);
      setSel({ id: r.ids[0]! });
      setNote(done(r.ids), "tool");
    },
    [say, setDoc, setNote, latest, setSel],
  );
  useEffect(() => {
    const before = slipsBefore.current;
    const d = latest.current.doc;
    if (!before || !view || !d) return;
    slipsBefore.current = null;
    const next = remapSlips(d, before, view.crossings, local);
    if (next !== d) setDoc(next);
  }, [view, local, setDoc, latest]);
  // The turnout the Turnout tool placed last, whose branch is drawn next (B097).
  const branchOf = useRef<Branch | null>(null);
  /**
   * Purpose: the track being drawn is dropped: when it was the branch of the turnout just placed, that turnout goes
   * too, as a turnout without a diverging track leads nowhere (Syria test, turnout 12 on track 9: Esc and a change
   * of tool kept it; Homlo, 22 Dec 2026). Side effects: changes the drawing and says so.
   * Output: the drawing without the turnout, or null when nothing was removed.
   */
  const dropBranch = useCallback((): Network | null => {
    const { draft: dr, doc: d } = latest.current;
    const br = branchDraft(dr, branchOf.current);
    if (!br || !d) return null;
    branchOf.current = null;
    const next = withoutBranchless(d, br.switch);
    if (next === d) return null;
    latest.current.doc = next;
    setDoc(next);
    // After the hint of the tool that comes next, as the newest line in Messages (see `changeTool`).
    setAfterHint({ text: tNow("rail.say.turnoutRemoved") });
    return next;
  }, [latest, setDoc, setAfterHint]);

  const startDraft = useCallback(
    (start: Anchor, d: Network, level: Track["level"], tracks: 1 | 2) => {
      const o = latest.current.trackOpts;
      setDraft(newTrack(d, start, { ...o, level, tracks }));
      setCursor(null);
      setSel(null);
    },
    [setDraft, latest, setCursor, setSel],
  );

  const finishDraft = useCallback(
    (end: Anchor | null): number | null => {
      const { draft: dr, doc: d } = latest.current;
      if (!dr || !d) return null;
      // A track from a connection straight back to itself has no length: keep drawing instead (a click near a
      // new turnout ended its branch on the leg it had just started from; Syria test run, B037).
      if (end && end.type !== "free" && dr.points.length === 0 && sameAnchor(end, dr.start)) return null;
      let t: Track = { ...dr, end };
      if (!end) {
        const last = t.points[t.points.length - 1];
        if (!last) {
          dropBranch();
          setDraft(null);
          return null;
        }
        t = {
          ...t,
          points: t.points.slice(0, -1),
          end: { type: "free", x: last.x, y: last.y, level: last.level ?? t.level },
        };
      }
      // A branch from a turnout to a station keeps beside the main line where it curves (O65).
      if (!t.points.length)
        t = {
          ...t,
          points: parallelCorners(d, t, (a) => (a.type === "free" ? [a.x, a.y] : (connLocal(a)?.p ?? null))),
        };
      const endC = t.end && t.end.type !== "free" ? connLocal(t.end) : null;
      // A new turnout faces the way its branch goes.
      const [d1, startC] = turnoutFacingBranch(d, t, connLocal(t.start), endC?.p ?? null);
      t = autoLeads(t, startC, endC, null, minLead);
      // Snapped to the free end of a drawn track: the two become one connected track, or, with the other number
      // of tracks, meet in a merge.
      const [joined, id] = joinAtFreeEnds({ ...d1, tracks: [...d1.tracks, t] }, t.id, {
        anchorAt: (a) => connLocal(a)?.p ?? null,
        radiusM: lastView.current?.params.recommended_radius_m ?? 0,
      });
      // The track is drawn: its station stub stays.
      pendingStub.current = null;
      setDoc(mergeAtFreeEnds(joined, id, (x) => mergeTurnout(lastView.current, x, joined)));
      setDraft(null);
      setCursor(null);
      // Stay in the track tool, ready for the next track.
      setSel(null);
      return id;
    },
    [connLocal, minLead, setDoc, setDraft, lastView, latest, pendingStub, setCursor, setSel, dropBranch],
  );

  const showIssues = useCallback(
    (ns: number[], at: { x: number; y: number }) => {
      const all = latest.current.view?.issues ?? [];
      const issues = ns.flatMap((n) => (all[n] ? [all[n]] : []));
      setIssuesAt(issues.length ? { issues, at } : null);
    },
    [latest],
  );
  const closeIssues = useCallback(() => setIssuesAt(null), []);
  useEffect(() => setIssuesAt(null), [tool]);
  useSelectCursor(map, tool === "select");

  // The tracks selected, for Split and Join.
  const selectedTracks =
    sel && doc ? [sel.id, ...(sel.more ?? [])].filter((id) => doc.tracks.some((x) => x.id === id)) : [];
  /** Purpose: Join: merge the selected tracks connected end to end into one track (one track: with its neighbours). */
  const joinTracksSelected = () => {
    const now = latest.current;
    if (!now.doc || !now.view || !selectedTracks.length) return;
    editTracks(joinSelected(now.doc, editViewOf(now.view), selectedTracks, local), ([a]) =>
      tNow("layout.rail.joined", { a: a! }),
    );
  };
  const changeTool = (t: RailTool) => {
    // Leaving the track tool keeps what was drawn: the track ends at its last point (a click on the tool
    // palette while drawing used to drop it without a word). Escape is the way to discard it.
    if (t !== "track") {
      // Said, so a click meant for the map under the palette does not end the track unnoticed.
      // After the new tool's hint, as the newest line in Messages: posted at once, it sat under the hint and was
      // missed (retest 14 Dec, O03).
      if (latest.current.draft?.points.length) setAfterHint({ text: tNow("rail.say.trackFinished") });
      finishDraft(null);
    }
    // A tool that places something shows its own settings, not the element selected before.
    if (t !== "select" && t !== "split" && t !== tool) setSel(null);
    if (t === "line" && !(picking && doc?.lines?.some((l) => l.id === picking))) return newLine();
    if (t !== "line" && dropEmptyLine()) setNote(tNow("rail.line.notKept"));
    setTool(t);
  };
  /** Purpose: start a new line with its stops still to pick, and the line tool to pick them. */
  const newLine = () => {
    const d0 = latest.current.doc;
    if (!d0) return;
    const [d, id] = addLine(d0, (view?.params.platform_length_m ?? 120) - 5, {
      empty: true,
      vehiclesOff,
      electrification: view?.params.electrification,
      view,
    });
    setDoc(d);
    setDraft(null);
    setCursor(null);
    setPicking(id);
    setSel(null);
    setNote(tNow("rail.pick.start"), "tool");
    setTool("line");
  };
  /**
   * Purpose: stop picking; a line left with fewer than two stops is not kept (a line needs two stations, Homlo
   * 14 Dec). Output: whether a line with one stop was dropped, for the note that says so.
   */
  const dropEmptyLine = (): boolean => {
    const { doc: d, picking: id } = latest.current;
    const line = id ? d?.lines?.find((l) => l.id === id) : null;
    setPicking(null);
    if (!d || !line || line.stations.length >= 2) return false;
    setDoc(removeLine(d, line.id));
    return line.stations.length === 1;
  };
  const toolChange = useRef(changeTool);
  toolChange.current = changeTool;
  /** Purpose: stop picking stops; the line stays open in the panel. */
  const finishLine = () => {
    setNote(dropEmptyLine() ? tNow("rail.line.notKept") : null);
    setTool("select");
  };
  /** Purpose: pick more stops for an existing line (they are added after its last stop). */
  const pickFor = (id: string | null) => {
    if (!id) return finishLine();
    setDraft(null);
    setCursor(null);
    setPicking(id);
    setTool("line");
  };

  return {
    editTracks,
    branchOf,
    dropBranch,
    startDraft,
    finishDraft,
    showIssues,
    issuesAt,
    closeIssues,
    selectedTracks,
    joinTracksSelected,
    changeTool,
    toolChange,
    finishLine,
    pickFor,
  };
}
