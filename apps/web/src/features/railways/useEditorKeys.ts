import { type Dispatch, type MutableRefObject, type SetStateAction, useEffect, useRef } from "react";
import { deleteElement, kindOf, update, updateSignal } from "./doc";
import {
  type Branch,
  branching,
  type Cursor,
  draftLevel,
  type LatestRef,
  type Selection,
  sigs,
} from "./editorState";
import { shiftLevel } from "./modes";
import type { NewTrackOpts, RailTool } from "./railPanelTypes";
import type { Anchor, Network, Track } from "./types";
import { typingKey } from "../../shell/typing";

/**
 * Purpose: the editor's keyboard shortcuts: tools, levels and points while drawing, flipping a signal,
 * deleting the selection. Side effects: listens to key presses on the window while mounted.
 */
export function useEditorKeys({
  latest,
  setDoc,
  setSel,
  setDraft,
  setCursor,
  setTrackOpts,
  finishDraft,
  finishLine,
  anchorAt,
  toolChange,
  branchOf,
  pendingTurnout,
}: {
  latest: LatestRef;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  setSel: Dispatch<SetStateAction<Selection | null>>;
  setDraft: Dispatch<SetStateAction<Track | null>>;
  setCursor: Dispatch<SetStateAction<Cursor | null>>;
  setTrackOpts: Dispatch<SetStateAction<NewTrackOpts>>;
  finishDraft: (end: Anchor | null) => void;
  finishLine: () => void;
  anchorAt: (a: Anchor) => [number, number] | null;
  toolChange: MutableRefObject<(t: RailTool) => void>;
  /** The turnout the Turnout tool placed last (see `branching`). */
  branchOf: MutableRefObject<Branch | null>;
  /** The turnout placed for the track being drawn as its branch (see `useRailDrawing`). */
  pendingTurnout: MutableRefObject<{ draft: number; switch: number } | null>;
}) {
  // Remade on every render: the key handler reads the latest ones, so it never deletes with an older view.
  const fns = useRef({ finishLine, anchorAt });
  fns.current = { finishLine, anchorAt };
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (typingKey(ev)) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const s = latest.current;
      const k = ev.key.toLowerCase();
      if (s.draft) {
        if (ev.key === "+" || ev.key === "=" || ev.key === "-" || ev.key === "_") {
          const up = ev.key === "+" || ev.key === "=";
          const level = shiftLevel(draftLevel(s.draft), up ? 1 : -1);
          setDraft({ ...s.draft, level });
          setTrackOpts((o) => ({ ...o, level }));
          ev.preventDefault();
          return;
        }
        if (ev.key === "Backspace" || ev.key === "Delete") {
          setDraft({ ...s.draft, points: s.draft.points.slice(0, -1) });
          ev.preventDefault();
          return;
        }
        if (ev.key === "Enter") return finishDraft(null);
        if (ev.key === "Escape") {
          // The branch of a turnout just placed, drawn or not: dropping it removes the turnout (Syria test,
          // turnout 12 on track 9), and the Turnout tool comes back for the next one (Damascus test, B097).
          const br = !!branching(s.draft, branchOf.current) || pendingTurnout.current?.draft === s.draft.id;
          setDraft(null);
          setCursor(null);
          if (br) toolChange.current("turnout");
          return;
        }
      }
      if (s.tool === "line" && (ev.key === "Enter" || ev.key === "Escape")) return fns.current.finishLine();
      // Escape with nothing being drawn: any other tool goes back to Select and move, keeping the selection
      // (a tool left active after Escape did nothing useful: Damascus Hijaz, 16 Dec); in Select it clears it.
      if (ev.key === "Escape") {
        if (s.tool !== "select") return toolChange.current("select");
        return setSel(null);
      }
      if (k === "f" && s.sel && s.doc && kindOf(s.doc, s.sel.id, sigs(s.view)) === "signal") {
        setDoc(
          updateSignal(s.doc, s.sel.id, (x) => ({ ...x, facing: x.facing === 1 ? -1 : 1 }), sigs(s.view)),
        );
        return;
      }
      // ] and [ turn the selected station's bearing by 5° clockwise and back (Shift: 15°); a rotation is the other way.
      if ((ev.key === "[" || ev.key === "]" || ev.key === "{" || ev.key === "}") && s.sel && s.doc) {
        const st = s.doc.stations.find((x) => x.id === s.sel!.id);
        if (st) {
          const step = (ev.key === "]" || ev.key === "}" ? -1 : 1) * (ev.shiftKey ? 15 : 5);
          const deg = (((Math.round(st.rotation_deg) + step) % 360) + 360) % 360;
          setDoc(update(s.doc, "stations", st.id, (x) => ({ ...x, rotation_deg: deg })));
          ev.preventDefault();
          return;
        }
      }
      if ((ev.key === "Delete" || ev.key === "Backspace") && s.sel && s.doc) {
        ev.preventDefault();
        // A track's free end picked as its first or last point is not deleted with its track.
        if (s.sel.end) return;
        if (s.sel.pi !== undefined) {
          const { id, pi } = s.sel;
          setDoc(update(s.doc, "tracks", id, (t) => ({ ...t, points: t.points.filter((_, i) => i !== pi) })));
          setSel({ id });
        } else {
          // Every selected track or station, when several are.
          const ids = [s.sel.id, ...(s.sel.more ?? [])];
          setDoc(ids.reduce((d, id) => deleteElement(d, id, fns.current.anchorAt, sigs(s.view)), s.doc));
          setSel(null);
        }
        return;
      }
      const tools: Record<string, RailTool> = {
        v: "select",
        s: "station",
        t: "track",
        b: "turnout",
        x: "crossover",
        g: "signal",
        k: "split",
        e: "takeover",
        c: "changeover",
        l: "line",
      };
      if (tools[k]) toolChange.current(tools[k]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // The refs and state setters are always the same.
  }, [
    branchOf,
    finishDraft,
    latest,
    pendingTurnout,
    setCursor,
    setDoc,
    setDraft,
    setSel,
    setTrackOpts,
    toolChange,
  ]);
}
