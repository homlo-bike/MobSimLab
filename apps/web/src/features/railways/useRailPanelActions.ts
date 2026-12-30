/**
 * What the railway side panel can do to the drawing and the map (delete, change the mode for new elements, rename
 * and separate stations, show a check, fit the map, edit tracks), and selecting what a comment chosen in the
 * console is about.
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import { type Dispatch, type MutableRefObject, type SetStateAction, useEffect } from "react";
import { tNow } from "../../i18n/i18n";
import type { ConsoleKind } from "../../shell/messageConsole";
import { useCommentFocus } from "../comments/focus";
import {
  describeClash,
  groupOf,
  normaliseName,
  placeToPlaceM,
  renamePlace,
  uniqueName,
} from "../naming/names";
import { placesOtherThan } from "../naming/registry";
import { deleteElement, resetSignals, stationPlaces } from "./doc";
import { type Cursor, type Selection, sigs } from "./editorState";
import { inHand, RAIL_FOCUS, withNewMode } from "./railEditorDefaults";
import { fitBox, flyNear, middleOf, placeOfElement } from "./railMapMoves";
import type { NewStationOpts, NewSwitchOpts, NewTrackOpts, RailTool } from "./RailPanel";
import { doubleToSingles, editViewOf, type TrackEditResult } from "./trackEdit";
import type { Anchor, LonLat, Network, RailMode, RailView, Track } from "./types";

interface Inputs {
  /** The map; null until it has loaded. */
  map: MapLibreMap | null;
  /** The drawing, its last view, the tool in hand and the track being drawn. */
  doc: Network | null;
  view: RailView | null;
  tool: RailTool;
  draft: Track | null;
  /** Browser storage key of the drawing, under which the mode for new elements is kept across undo. */
  optsKey: string | undefined;
  /** Stations closer than this share a name, m. */
  stationGroupingM: number;
  /** Degrees to the drawing's local metres. */
  local: (ll: LonLat) => [number, number];
  /** Where a connection point is, in local metres. */
  anchorAt: (a: Anchor) => [number, number] | null;
  /** Changes the tool as the tool palette does, and the same through a ref for effects. */
  changeTool: (t: RailTool) => void;
  toolChange: MutableRefObject<(t: RailTool) => void>;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  setSel: Dispatch<SetStateAction<Selection | null>>;
  setDraft: Dispatch<SetStateAction<Track | null>>;
  setCursor: Dispatch<SetStateAction<Cursor | null>>;
  setTrackOpts: Dispatch<SetStateAction<NewTrackOpts>>;
  setStationOpts: Dispatch<SetStateAction<NewStationOpts>>;
  setSwitchOpts: Dispatch<SetStateAction<NewSwitchOpts>>;
  /** Ends the track being drawn there (null: at its last point). */
  finishDraft: (end: Anchor | null) => number | null;
  /** Applies a track edit and says what it did. */
  editTracks: (r: TrackEditResult, done: (ids: number[]) => string) => void;
  /** Posts what the tool says to the message console. */
  setNote: (text: string | null, kind?: ConsoleKind) => void;
}

/**
 * Purpose: the actions of the railway side panel, and the selection of the object a comment chosen in the console
 * is about. Inputs: see `Inputs`. Output: the panel's actions. Side effects: changes the drawing, the selection, the
 * tool and the map view.
 */
export function useRailPanelActions({
  map,
  doc,
  view,
  tool,
  draft,
  optsKey,
  stationGroupingM,
  local,
  anchorAt,
  changeTool,
  toolChange,
  setDoc,
  setSel,
  setDraft,
  setCursor,
  setTrackOpts,
  setStationOpts,
  setSwitchOpts,
  finishDraft,
  editTracks,
  setNote,
}: Inputs) {
  // A comment chosen in the console's Comments tab: select its station, track, switch or signal and bring the map
  // onto it; for a service line, the select tool, whose panel opens the line and fits the map to it.
  const { focus: railFocus, done: railFocusDone } = useCommentFocus(RAIL_FOCUS);
  useEffect(() => {
    if (!railFocus || !view || !doc) return;
    if (railFocus.type === "service-line") {
      // A line no longer in the drawing (a saved system test of a line since deleted): nothing to open, so the
      // selection and the tool stay as they are.
      if (!doc.lines?.some((l) => l.id === railFocus.id)) return railFocusDone(railFocus.n);
      if (tool !== "select" && tool !== "line") toolChange.current("select");
      // The service lines list, which opens the line, shows only while nothing is selected.
      setSel(null);
      return;
    }
    railFocusDone(railFocus.n);
    const id = Number(railFocus.id);
    if (!Number.isFinite(id)) return;
    if (tool !== "select") toolChange.current("select");
    setSel({ id });
    const centre = (t?: { centre: LonLat[] }) => (t ? middleOf(t) : undefined);
    const place =
      railFocus.type === "station"
        ? view.stations.find((x) => x.id === id)?.lonlat
        : railFocus.type === "track"
          ? centre(view.tracks.find((x) => x.id === id))
          : railFocus.type === "switch"
            ? centre(view.tracks.find((x) => x.id === view.switches.find((w) => w.id === id)?.track))
            : view.signals.find((x) => x.id === id)?.lonlat;
    if (place && map) flyNear(map, place);
  }, [railFocus, railFocusDone, view, doc, tool, map, setSel, toolChange]);

  /** Every other tool's stops and places, and this railway's stations: what a station's name is checked against. */
  const placesWith = (d: Network) => [...placesOtherThan("rail"), ...stationPlaces(d, view)];
  const panelActions = {
    local,
    setTool: changeTool,
    setDoc,
    select: setSel,
    setTrackOpts: (o: NewTrackOpts) => {
      setTrackOpts(o);
      if (draft)
        setDraft({
          ...draft,
          tracks: draft.start.type === "switch" ? draft.tracks : o.tracks,
          level: o.level,
          power: o.power,
          use: o.use,
        });
    },
    setStationOpts,
    setSwitchOpts,
    finishDraft: () => finishDraft(null),
    cancelDraft: () => {
      setDraft(null);
      setCursor(null);
    },
    remove: (id: number) => {
      if (!doc) return;
      setDoc(deleteElement(doc, id, anchorAt, sigs(view)));
      setSel(null);
    },
    // The panel's mode is the mode for new stations and tracks. What is already drawn keeps its
    // railway system: elements that followed the old network mode get it as their own.
    setMode: (mode: RailMode) => {
      if (!doc) return;
      const kept = optsKey ? inHand.get(optsKey) : undefined;
      if (kept) kept.mode = mode;
      setDoc(withNewMode(doc, mode, view));
    },
    renameStation: (id: number, name: string) => {
      if (!doc || !name.trim()) return;
      const r = renamePlace(`rail:${id}`, name, placesWith(doc), stationGroupingM);
      const members = new Set(r.members.filter((m) => m.startsWith("rail:")).map((m) => Number(m.slice(5))));
      members.add(id);
      setDoc({ ...doc, stations: doc.stations.map((s) => (members.has(s.id) ? { ...s, name: r.name } : s)) });
      setNote(describeClash(r, stationGroupingM), "warning");
    },
    namePartners: (id: number) => {
      if (!doc) return [];
      const places = placesWith(doc);
      const self = places.find((p) => p.id === `rail:${id}`);
      if (!self) return [];
      return groupOf(self.id, places, stationGroupingM)
        .filter((p) => p.id !== self.id && normaliseName(p.name) === normaliseName(self.name))
        .map((p) => ({ name: p.name, distanceM: Math.round(placeToPlaceM(self, p)) }))
        .sort((a, b) => a.distanceM - b.distanceM);
    },
    separateStation: (id: number) => {
      const st = doc?.stations.find((s) => s.id === id);
      if (!doc || !st) return;
      const places = placesWith(doc);
      const name = uniqueName(st.name, places, new Set([`rail:${id}`]));
      setDoc({
        ...doc,
        stations: doc.stations.map((s) => (s.id === id ? { ...s, name, separate: true } : s)),
      });
    },
    showIssue: (at: LonLat | null, ref: number | null) => {
      if (ref) setSel({ id: ref });
      // Without a place of its own, the check is shown at the station, track or switch it is about.
      const place = at ?? (ref && view ? placeOfElement(view, ref) : null);
      if (place && map) flyNear(map, place);
    },
    doubleToSingles: (id: number) => {
      if (!doc || !view) return;
      editTracks(doubleToSingles(doc, editViewOf(view), id, local), ([a, b]) =>
        tNow("rail.edit.singlesDone", { a: a!, b: b! }),
      );
    },
    resetSignals: () => {
      if (!doc) return;
      setDoc(resetSignals(doc));
      setSel(null);
      setNote(tNow("rail.signalsReset"));
    },
    fitPlaces: (points: LonLat[]) => {
      if (!map || points.length === 0) return;
      if (points.length === 1) return flyNear(map, points[0]!);
      const lon = points.map((p) => p[0]);
      const lat = points.map((p) => p[1]);
      map.fitBounds(
        [
          [Math.min(...lon), Math.min(...lat)],
          [Math.max(...lon), Math.max(...lat)],
        ],
        { padding: 60, maxZoom: 16 },
      );
    },
    viewBox: (): [number, number, number, number] | null => {
      if (!map) return null;
      const b = map.getBounds();
      return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    },
    fit: () => {
      const b = view?.bbox;
      if (b && map) fitBox(map, b, { padding: 60 });
    },
  };

  return panelActions;
}
