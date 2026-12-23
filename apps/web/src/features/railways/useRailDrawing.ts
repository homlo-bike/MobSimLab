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
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import { emptyNetwork, isEmptyDrawing, rememberIds, repairAnchors } from "./doc";
import { type EditorState, withoutBranchless } from "./editorState";
import { RAIL_MODES } from "./modes";
import { inHand, withNewMode } from "./railEditorDefaults";
import { savable, upgradeLines } from "./serviceLines";
import type { Network, RailMode, Track } from "./types";

/**
 * Purpose: hold the drawing and the track being drawn. `setDoc` and `setDraft` build on the latest change at once
 * (through `latestRef`, which the editor fills with its state on every render).
 */
export function useRailDrawing({ initial }: { initial: Network | null }) {
  // A drawing saved with tracks that point at a deleted station is repaired as it opens.
  // A drawing saved with tracks that point at a deleted station is repaired as it opens, and its lines move off
  // catalogue entries that were whole coupled trains (serviceLines.ts, RETIRED_CONSISTS).
  const [doc, setDocState] = useState<Network | null>(() =>
    initial ? upgradeLines(repairAnchors(initial)) : initial,
  );
  // A new drawing's mode: the first rail mode the project plans to use (metro when the plan names none).
  const planned = usePlannedModes();
  const plannedRail = offeredModes(RAIL_MODES, (m) => m.id, planned);
  const newMode: RailMode =
    planned.length && plannedRail.length < RAIL_MODES.length ? plannedRail[0]!.id : "metro";
  const [draft, setDraftState] = useState<Track | null>(null);
  const latestRef = useRef<EditorState | null>(null);
  // Clicks can come faster than the page renders, above all on a large network: each change is written to
  // `latest` at once, so the next click builds on it instead of on the drawing as it was last rendered (which
  // lost the first point of a track, or the track before).
  const setDoc = useCallback<Dispatch<SetStateAction<Network | null>>>((next) => {
    const before = latestRef.current?.doc ?? null;
    const made = typeof next === "function" ? next(before) : next;
    // The id of a deleted object is not given again.
    const value = made && made !== before ? rememberIds(before, made) : made;
    if (latestRef.current) latestRef.current.doc = value;
    setDocState(value);
  }, []);
  // A station stub drawn for the track being drawn from a station's two-track point (Homlo, 18 Dec 2026): it goes
  // again when the track is not drawn after all.
  const pendingStub = useRef<{ draft: number; track: number } | null>(null);
  // A turnout placed for the track being drawn as its branch: it goes again when the branch is not drawn after all
  // (Escape, Cancel, another tool, no point drawn), as a turnout without a diverging track leads nowhere (Syria
  // test, turnout 12 on track 9; Homlo, 22 Dec 2026). `turnoutsDropped` counts the turnouts removed, for the
  // message that says so.
  const pendingTurnout = useRef<{ draft: number; switch: number } | null>(null);
  const [turnoutsDropped, setTurnoutsDropped] = useState(0);
  const setDraft = useCallback<Dispatch<SetStateAction<Track | null>>>((next) => {
    const before = latestRef.current?.draft ?? null;
    const value = typeof next === "function" ? next(before) : next;
    // The track drawn from a station's two-track point was dropped (Escape, or no point drawn): its stub goes too.
    const stub = pendingStub.current;
    if (stub && before?.id === stub.draft && value?.id !== stub.draft) {
      pendingStub.current = null;
      const d = latestRef.current?.doc ?? null;
      if (d) {
        const doc2: Network = {
          ...d,
          tracks: d.tracks.filter((t) => t.id !== stub.track),
          switches: d.switches.filter((w) => w.track !== stub.track),
        };
        latestRef.current!.doc = doc2;
        setDocState(doc2);
      }
    }
    // The branch of a new turnout was dropped: the turnout goes too, unless a track was drawn from it after all.
    const turnout = pendingTurnout.current;
    if (turnout && before?.id === turnout.draft && value?.id !== turnout.draft) {
      pendingTurnout.current = null;
      const d = latestRef.current?.doc ?? null;
      const d2 = d && withoutBranchless(d, turnout.switch);
      if (d && d2 && d2 !== d) {
        // The id of the removed turnout is not given again.
        const kept = rememberIds(d, d2);
        latestRef.current!.doc = kept;
        setDocState(kept);
        setTurnoutsDropped((n) => n + 1);
      }
    }
    if (latestRef.current) latestRef.current.draft = value;
    setDraftState(value);
  }, []);

  return {
    doc,
    setDoc,
    draft,
    setDraft,
    latestRef,
    pendingStub,
    pendingTurnout,
    turnoutsDropped,
    planned,
    plannedRail,
    newMode,
  };
}

/**
 * Purpose: start a new drawing at the map centre, give back the mode chosen after undo, let an empty drawing follow
 * the plan and the map, hold a drag as one change, and save every change.
 */
export function useRailDrawingSaves({
  map,
  doc,
  draft,
  setDoc,
  latestRef,
  planned,
  plannedRail,
  newMode,
  optsKey,
  initial,
  resumed,
  onDocChange,
}: {
  map: MapLibreMap | null;
  doc: Network | null;
  draft: Track | null;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  latestRef: MutableRefObject<EditorState | null>;
  planned: readonly string[];
  plannedRail: readonly (typeof RAIL_MODES)[number][];
  newMode: RailMode;
  optsKey: string | undefined;
  initial: Network | null;
  resumed: MutableRefObject<boolean>;
  onDocChange: ((doc: Network) => void) | undefined;
}) {
  // A new drawing starts at the map centre.
  useEffect(() => {
    if (!map || doc) return;
    const c = map.getCenter();
    setDoc(emptyNetwork((optsKey && inHand.get(optsKey)?.mode) || newMode, [c.lng, c.lat]));
  }, [map, doc, newMode, optsKey, setDoc]);
  // The mode chosen for new stations and tracks is the planner's, like the tool in hand: undo takes back what
  // was drawn, not that choice (the third station of a regional railway came out as a tram stop; Syria test,
  // bug 43). The drawing undo brought back is given the choice again, and saved with the next change.
  // A drawing repaired as it opens is not saved for that alone: opening a project never saves it (B102, an old
  // copy's railway was saved on opening the Create page). The repair goes with the next change.
  const quiet = useRef<Network | null>(initial && doc !== initial ? doc : null);
  useEffect(() => {
    const chosen = optsKey ? inHand.get(optsKey)?.mode : undefined;
    const d = latestRef.current?.doc;
    if (!resumed.current || !chosen || !d || d.mode === chosen) return;
    setDoc(withNewMode(d, chosen));
    quiet.current = latestRef.current?.doc ?? null;
    // Once, as the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // An empty drawing follows the project's plan while the planner has not chosen: a plan changed to regional
  // rail alone no longer leaves the tram of the first plan as the mode of the first station.
  useEffect(() => {
    if (!doc || !isEmptyDrawing(doc) || doc.mode === newMode) return;
    if (optsKey && inHand.get(optsKey)?.mode) return;
    if (!planned.length || plannedRail.length === RAIL_MODES.length) return;
    if (plannedRail.some((m) => m.id === doc.mode)) return;
    setDoc({ ...doc, mode: newMode, params: null, train_length_m: null });
  }, [doc, newMode, optsKey, planned.length, plannedRail, setDoc]);
  // Positions are local metres around the drawing's origin, which is only exact near it: an origin left where the
  // map first opened (say over Europe) rotates and stretches a station drawn 2,500 km away. While nothing is drawn,
  // the origin follows the map.
  const draftNow = useRef(draft);
  draftNow.current = draft;
  useEffect(() => {
    if (!map) return;
    const follow = () => {
      if (draftNow.current) return;
      const c = map.getCenter();
      setDoc((d) =>
        d && isEmptyDrawing(d) && (d.origin[0] !== c.lng || d.origin[1] !== c.lat)
          ? { ...d, origin: [c.lng, c.lat] }
          : d,
      );
    };
    map.on("moveend", follow);
    return () => {
      map.off("moveend", follow);
    };
  }, [map, setDoc]);
  // Save every change; an empty drawing only once something was drawn or saved before.
  const docChanged = useRef(onDocChange);
  docChanged.current = onDocChange;
  const drawn = useRef(initial !== null);
  // A drag (a station, switch, signal or handle) is one change to undo: while it is under way the drawing is
  // only shown here, and sent once it ends.
  const holding = useRef(false);
  const [released, setReleased] = useState(0);
  const hold = useCallback((on: boolean) => {
    if (holding.current === on) return;
    holding.current = on;
    if (!on) setReleased((n) => n + 1);
  }, []);
  // A drag ends when the button is let go, wherever that is (also outside the map).
  useEffect(() => {
    const end = () => hold(false);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("mouseup", end, true);
    window.addEventListener("touchend", end, true);
    return () => {
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("mouseup", end, true);
      window.removeEventListener("touchend", end, true);
    };
  }, [hold]);
  useEffect(() => {
    if (!doc || holding.current) return;
    drawn.current ||= doc.stations.length + doc.tracks.length + doc.switches.length > 0;
    // The mode given back after undo is not a change of its own: it is saved with the next one.
    if (drawn.current && doc !== quiet.current)
      docChanged.current?.(savable(doc, latestRef.current!.picking));
  }, [doc, released, latestRef]);
  // A change the editor makes of itself, such as the switches pinned where a build put them (switchPins.ts): saved
  // with the next change, not for that alone.
  const keepQuiet = useCallback((d: Network) => {
    quiet.current = d;
  }, []);
  return { holding, released, hold, keepQuiet };
}
