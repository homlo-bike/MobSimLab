/**
 * Taking over railways from the project's OpenStreetMap import, and what OSM changed under taken-over tracks since.
 */
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { osmImportNow, watchLiveData } from "../../geodata/projectData";
import { useI18n } from "../../i18n/i18n";
import type { ConsoleKind } from "../../shell/messageConsole";
import type { RailEditorEngine } from "./editorEngine";
import type { Selection } from "./editorState";
import { joinEnds } from "./joinEnds";
import type { RailTool } from "./RailPanel";
import {
  importRefreshed,
  railAreaXml,
  slipsAt,
  takenTracks,
  takenWays,
  takeOver,
  takeOverWithPlan,
} from "./takeover";
import type {
  LonLat,
  Network,
  OsmChange,
  RailMode,
  RailView,
  TakenTrack,
  TakeoverLine,
  TakeoverPlan,
} from "./types";

interface Inputs {
  /** The editor's engine, and whether it has loaded. */
  engine: MutableRefObject<RailEditorEngine | null>;
  ready: boolean;
  /** The drawing and its last view. */
  doc: Network | null;
  view: RailView | null;
  /** Browser storage key of the drawing; the OSM area read is kept under it. */
  optsKey: string | undefined;
  /** The project area's rings: the railways are read live for them when there is no import. */
  areaRings: readonly (readonly LonLat[])[];
  /** Every railway of the project's OSM import (OSM XML, null without one). */
  fetchArea: () => Promise<string | null>;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  setSel: Dispatch<SetStateAction<Selection | null>>;
  setTool: Dispatch<SetStateAction<RailTool>>;
  /** Posts what the tool says to the message console. */
  setNote: (text: string | null, kind?: ConsoleKind) => void;
}

/**
 * Purpose: what the railway editor needs for taking over OSM railways. Inputs: see `Inputs`. Output: the current
 * OSM import, what changed under taken-over tracks, the key of the OSM area read, whether the project has no import,
 * and the Take over handler for a drawing and its view. Side effects: reads the OSM area, changes the drawing, the
 * selection and the tool, and posts to the message console.
 */
export function useRailTakeover({
  engine,
  ready,
  doc,
  view,
  optsKey,
  areaRings,
  fetchArea,
  setDoc,
  setSel,
  setTool,
  setNote,
}: Inputs) {
  const { t } = useI18n();
  /** Slips OSM tags at the diamonds of the tracks just taken over: put in once a build shows the crossings. */
  const pendingSlips = useRef<{ track: number; slips: TakeoverPlan["slips"] } | null>(null);
  // The OSM rail tool found no OSM import, so its hint says that instead of "the railways are shown" (O25).
  const [takeoverNoImport, setTakeoverNoImport] = useState(false);
  // The project's current OpenStreetMap import: once it is refreshed, what changed under taken-over tracks is listed.
  const osmImport = useSyncExternalStore((f) => watchLiveData(() => f()), osmImportNow, osmImportNow);
  // After a take-over, the slips OSM tags go into the diamonds the first build with the new tracks finds.
  useEffect(() => {
    const p = pendingSlips.current;
    if (!p || !view || !view.tracks.some((x) => x.id === p.track)) return;
    pendingSlips.current = null;
    const add = slipsAt(view, p.slips);
    if (add.length) setDoc((d) => (d ? { ...d, slips: [...(d.slips ?? []), ...add] } : d));
  }, [view, setDoc]);

  // What changed in OSM under taken-over tracks since they were taken over or last checked (nothing is changed).
  const [osmChanges, setOsmChanges] = useState<OsmChange[]>([]);
  const refreshed = !!doc && importRefreshed(doc, osmImport);
  const taken = useMemo(
    () => (doc && refreshed ? JSON.stringify([takenTracks(doc), [...takenWays(doc)]]) : null),
    [doc, refreshed],
  );
  // Without an import the railways are read live for the project area, so a changed area reads them again.
  const areaKey = `${optsKey ?? "railway"}|${osmImport ?? JSON.stringify(areaRings)}`;
  useEffect(() => {
    const e = ready ? engine.current : null;
    if (!taken || !e) {
      setOsmChanges([]);
      return;
    }
    let alive = true;
    const [tracks, ways] = JSON.parse(taken) as [TakenTrack[], number[]];
    railAreaXml(areaKey, fetchArea)
      .then((xml) => (xml == null ? [] : e.takeoverChanges(xml, tracks, ways)))
      .then(
        (c) => alive && setOsmChanges(c),
        () => alive && setOsmChanges([]),
      );
    return () => {
      alive = false;
    };
  }, [taken, ready, areaKey, fetchArea, engine]);

  /**
   * Purpose: the handler of the OSM rail panel's Take over: the chosen lines become tracks (with the stations and
   * switches of the plan), ends that meet are joined, the new tracks are selected and the note says what was made.
   */
  const takeOverFor =
    (doc: Network, view: RailView) =>
    async (lines: TakeoverLine[], mode: RailMode | null, plan: TakeoverPlan | null) => {
      const today = new Date().toISOString().slice(0, 10);
      const turnoutFor = (m: RailMode) => view.modes[m]?.params.default_turnout || null;
      const r = plan
        ? takeOverWithPlan(
            doc,
            lines,
            plan,
            mode,
            today,
            osmImport,
            turnoutFor,
            (m) => view.modes[m]?.turnouts ?? view.turnouts,
          )
        : { ...takeOver(doc, lines, mode, today, osmImport), made: null };
      // Ends that meet become one track, and lines that end on another leave it by a turnout.
      const e = engine.current;
      let joined: Awaited<ReturnType<typeof joinEnds>> | null = null;
      if (e)
        try {
          // The take-over's OSM switches may still be shortened to fit a branch turnout; the drawing's may not.
          const had = new Set(doc.switches.map((w) => w.id));
          const made = r.doc.switches.filter((w) => !had.has(w.id)).map((w) => w.id);
          joined = await joinEnds(r.doc, e, r.ids, null, made);
        } catch {
          joined = null;
        }
      const ids = joined ? joined.ids : r.ids;
      setDoc(joined ? joined.doc : r.doc);
      setSel(ids.length ? { id: ids[0]!, more: ids.slice(1) } : null);
      setTool("select");
      if (plan?.slips.length && ids.length) pendingSlips.current = { track: ids[0]!, slips: plan.slips };
      const km = lines.reduce((s, l) => s + l.length_m, 0) / 1000;
      const done = t("rail.takeover.done", { count: lines.length, km: km.toFixed(1) });
      const places = r.made
        ? ` ${t("rail.takeover.donePlaces", { stations: r.made.stations, switches: r.made.switches })}` +
          (r.made.leftOut.length ? ` ${t("rail.takeover.noRoom", { names: r.made.leftOut.join(", ") })}` : "")
        : "";
      const joins =
        joined && joined.made.joined + joined.made.switches > 0
          ? ` ${t("rail.joinEnds.done", { joined: joined.made.joined, switches: joined.made.switches })}`
          : "";
      setNote(done + places + joins, "tool");
    };

  return { osmImport, osmChanges, areaKey, takeoverNoImport, setTakeoverNoImport, takeOverFor };
}
