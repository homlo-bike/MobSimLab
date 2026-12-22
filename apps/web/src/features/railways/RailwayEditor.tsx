import { outsideDrawings } from "../area/outside";
import { type Map as MapLibreMap } from "maplibre-gl";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tNow, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { fetchStreetTile } from "../street-lines/engine";
import type { DelayShares, TileFetcher } from "../street-lines/types";
import type { StreetSetup } from "../street-setup/types";
import {
  autoLeads,
  turnoutFacingBranch,
  rememberIds,
  repairAnchors,
  emptyNetwork,
  isEmptyDrawing,
  newTrack,
  stationPlaces,
  type LeadRule,
  type LocalConnection,
} from "./doc";
import { useKeptOpts } from "./keptOpts";
import { type LinePaths } from "./linePaths";
import {
  type Cursor,
  type Dragging,
  draftLevel,
  type EditorState,
  sameAnchor,
  type Selection,
  type Branch,
  branching,
} from "./editorState";
import { fetchRailArea, fetchRailOverview, fetchRailTile } from "./engine";
import { STATION_GROUPING_M } from "../naming/names";
import { publishPlaces } from "../naming/registry";
import { joinAtFreeEnds } from "./trackEnds";
import { mergeAtFreeEnds, mergeTurnout } from "./merges";
import { RAIL_MODES } from "./modes";
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import {
  RailPanel,
  type NewStationOpts,
  type NewSwitchOpts,
  type NewTrackOpts,
  type RailTool,
} from "./RailPanel";
import { RailToolPalette } from "./RailToolPalette";
import { addLine, removeLine, savable, withLineTrains } from "./serviceLines";
import type { ServiceCalendar } from "../../workspace/calendar";
import type {
  Anchor,
  CrossingView,
  FeatureCollection,
  IssueView,
  LonLat,
  Network,
  RailEngineLoader,
  RailMode,
  SwitchChoice,
  Track,
  Level,
} from "./types";
import { editViewOf, joinSelected, remapSlips, type TrackEditResult } from "./trackEdit";
import { markChecked } from "./takeover";
import { OsmChangesSection } from "./OsmChangesSection";
import { TakeoverPanel } from "./TakeoverPanel";
import type { Timetable } from "../journey-planner/types";
import { useEditHandles } from "./useEditHandles";
import { useEditorKeys } from "./useEditorKeys";
import { parallelCorners } from "./parallelBranch";
import { useMapEditing } from "./useMapEditing";
import { IssuePopover, useSelectCursor } from "./IssuePopover";
import { useRailTiles } from "./useRailTiles";
import { fetchTerrainHeights } from "./useTerrainHeights";
import { type ConsoleKind, useConsoleNotice, useMessageConsole } from "../../shell/messageConsole";
import {
  HINTS,
  inHand,
  likeLastTrack,
  NEW_STATION,
  NEW_SWITCH,
  NO_CALENDAR,
  NO_SETUPS,
  NO_STOPS,
  withNewMode,
} from "./railEditorDefaults";
import { RailConsoleMessages } from "./RailConsoleMessages";
import { useRailPanelActions } from "./useRailPanelActions";
import { useRailTakeover } from "./useRailTakeover";
import { useRailMapLayers } from "./useRailMapLayers";
import { useRailPicking } from "./useRailPicking";
import { useRailPublish } from "./useRailPublish";
import { useRailBuild, useRailEngine } from "./useRailBuild";

interface Props {
  /** The map; `null` until it has loaded. */
  map: MapLibreMap | null;
  /** Where the side panel renders; inline when `null`. */
  panel?: HTMLElement | null;
  /**
   * Loader of an engine that runs in the page, for tests. Without one the engine runs in a Web Worker, so the
   * page never waits for a build.
   */
  loadEngine?: RailEngineLoader;
  /** Street tile loader (OSM XML) for level crossings; tests inject a fake. */
  fetchTile?: TileFetcher;
  /**
   * Told the track topology (contracts/rail-topology.schema.json) whenever the level crossings change,
   * so the street line tool can add the expected wait at them to bus running times.
   */
  onTopologyChange?: (topology: unknown) => void;
  /** Railway tile loader (OSM XML) for existing railways; tests inject a fake. */
  fetchRails?: TileFetcher;
  /** Every railway of the project's OSM import (OSM XML, null without one), to take over; tests inject a fake. */
  fetchArea?: () => Promise<string | null>;
  /** The overview of existing railways in a box, drawn while zoomed out past the railway tiles. */
  fetchOverview?: (b: [number, number, number, number]) => Promise<FeatureCollection>;
  /** Ground heights at points (m, null without data) for the tracks' vertical profiles; tests inject a fake. */
  fetchHeights?: (points: LonLat[]) => Promise<(number | null)[]>;
  /** Load and draw existing railways from OpenStreetMap (app setting, off by default). */
  existingRailways?: boolean;
  /** The planner's street setups from the GIS tab (tram own lane or mixed traffic…), over OSM. */
  streetSetups?: readonly StreetSetup[];
  /** The project's delays in traffic for trams in streets (Project preferences); the library's when absent. */
  delays?: DelayShares | null;
  /** The project's design rules per mode (Project preferences), as `<mode>.<field>`; the library's when absent. */
  designValues?: Readonly<Record<string, number>> | null;
  /** The project's text design values per mode (electrification, colour, level crossings, signalling). */
  designTexts?: Readonly<Record<string, string>> | null;
  /** The project's preference values by id (running values of the service lines: dwell, layover…). */
  prefValues?: Readonly<Record<string, number>> | null;
  /** The project calendar (peak windows of each day type); the default calendar when absent. */
  calendar?: ServiceCalendar;
  /** The project's choice from the switches and crossings catalogue (Project preferences); all when absent. */
  switchChoice?: SwitchChoice | null;
  /**
   * Name the station tracks under the pointer where connection points overlap (Project preferences → Visuals);
   * on when absent.
   */
  trackHint?: boolean;
  /** The colour of the tracks and stations on each level (Project preferences → Visuals); the defaults when absent. */
  levelColors?: Record<Level, string>;
  /** Stations closer than this share a name, m (`analysis.station_grouping_m`); the library's when absent. */
  stationGroupingM?: number;
  /** Stops of the project's other modes (street lines, cable cars, ferries): a station beside one is a hub. */
  otherStops?: readonly LonLat[];
  /** The polygons of the project area: a station or track placed outside them is said on the map. */
  area?: readonly { ring: readonly LonLat[] }[];
  /** Opens the project area's settings, from the notice about a drawing outside it. */
  onOpenArea?: () => void;
  /** The drawing saved with the project, or null to start a new one at the map centre. */
  initial?: Network | null;
  /** Whether the map moves onto the saved drawing when the tool opens; false keeps the map where it is. */
  frame?: boolean;
  /** Browser storage key under which the settings for new tracks, stations and switches are remembered. */
  optsKey?: string;
  /** Told about the drawing after every change, so the project can save it. */
  onDocChange?: (doc: Network) => void;
  /**
   * Called with the published service lines' timetable (`null` when withdrawn), for the journey planner, and the
   * tracks each line's trains take on any day type, for maps that show the lines.
   */
  onPublish?: (timetable: Timetable | null, paths?: LinePaths) => void;
  /**
   * Told while a change is under way (a track half drawn, a drag), so someone else's saved railway waits until it
   * is done instead of opening the editor again under the planner's hands.
   */
  onBusy?: (busy: boolean) => void;
}

export type { Selection } from "./editorState";

/**
 * Purpose: railway design tool (ADR-0030, ADR-0033), laid out like the railways tab of the line
 * and track drawing mockup. The planner places stations, draws tracks between their connection
 * points, and places catalogue switches; the engine fits curves, levels and ramps, draws
 * everything to scale and checks the design live.
 * Side effects: adds layers, markers and handlers to the map while mounted.
 */
/** How long the edits must pause before the whole network's checks are built, ms. */

export function RailwayEditor({
  map,
  panel = null,
  loadEngine,
  fetchTile = fetchStreetTile,
  onTopologyChange,
  fetchRails = fetchRailTile,
  fetchArea = fetchRailArea,
  fetchOverview = fetchRailOverview,
  fetchHeights = fetchTerrainHeights,
  existingRailways = false,
  streetSetups = NO_SETUPS,
  delays = null,
  designValues = null,
  designTexts = null,
  prefValues = null,
  calendar = NO_CALENDAR,
  switchChoice = null,
  trackHint: trackHintOn = true,
  levelColors,
  stationGroupingM = STATION_GROUPING_M,
  otherStops = NO_STOPS,
  area,
  onOpenArea,
  initial = null,
  frame = true,
  optsKey,
  onDocChange,
  onPublish,
  onBusy,
}: Props) {
  const { t } = useI18n();
  // Catalogue trains the project does not use (Project preferences → Vehicles).
  const vehiclesOff = useVehiclesOff();
  // A drawing saved with tracks that point at a deleted station is repaired as it opens.
  const [doc, setDocState] = useState<Network | null>(() => (initial ? repairAnchors(initial) : initial));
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
    if (latestRef.current) latestRef.current.draft = value;
    setDraftState(value);
  }, []);
  const [cursor, setCursor] = useState<Cursor | null>(null);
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
  const [sel, setSel] = useState<Selection | null>(null);
  // Remembered per project in this browser, so tracks drawn after a reload are like those before it.
  // Where this browser remembers nothing yet, new tracks are electrified like the track drawn last: in a
  // railway drawn without electrification the next track was electrified again after a reload (Syria test,
  // bug 17).
  const [likeDrawn] = useState<NewTrackOpts>(() => likeLastTrack(doc));
  const [trackOpts, setTrackOpts] = useKeptOpts<NewTrackOpts>(optsKey && `${optsKey}.track`, likeDrawn);
  const [stationOpts, setStationOpts] = useKeptOpts<NewStationOpts>(
    optsKey && `${optsKey}.station`,
    NEW_STATION,
  );
  const [switchOpts, setSwitchOpts] = useKeptOpts<NewSwitchOpts>(optsKey && `${optsKey}.switch`, NEW_SWITCH);
  // The errors and warnings whose marker was clicked, and where.
  const [issuesAt, setIssuesAt] = useState<{ issues: IssueView[]; at: { x: number; y: number } } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  // What the tool says (how a station was named, what to do next) goes to the message console.
  const { post } = useMessageConsole();
  const source = t("create.rail");
  const setNote = useCallback(
    (text: string | null, kind: ConsoleKind = "system") => {
      if (text) post(kind, source, text);
    },
    [post, source],
  );
  // A note that must follow the hint of a tool just chosen: posted once that hint is (child effects run first).
  const [afterHint, setAfterHint] = useState<{ text: string } | null>(null);
  useEffect(() => {
    if (afterHint) setNote(afterHint.text);
  }, [afterHint, setNote]);
  const [picking, setPicking] = useState<string | null>(null);

  const { engine, ready, loadedTiles } = useRailEngine({ loadEngine, optsKey, setError });

  const { streets, setStreets, streetNote, loadUnder } = useRailTiles({
    map,
    ready,
    engine,
    fetchTile,
    fetchRails,
    fetchOverview,
    existingRailways,
    streetSetups,
    delays,
    designValues,
    designTexts,
    switchChoice,
    tiles: loadedTiles,
  });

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
    if (drawn.current && doc !== quiet.current) docChanged.current?.(savable(doc, latest.current.picking));
  }, [doc, released]);

  // Read through a ref so the callbacks built on it keep their identity while the drawing changes:
  // the edit handles are rebuilt when they change, which would end a drag after its first step.
  // Imports and analyses cover the project area only, so drawing past its edge is said as it happens.
  const outsideArea = useMemo(
    () => !!doc && !!area?.length && outsideDrawings({ railway: doc }, area).length > 0,
    [doc, area],
  );
  const areaRings = useMemo(() => (area ?? []).map((a) => a.ring), [area]);
  const docRef = useRef(doc);
  docRef.current = doc;
  const local = useCallback(
    (ll: LonLat): [number, number] => {
      const d = docRef.current;
      return engine.current && d ? engine.current.toLocal(d.origin, ll) : [0, 0];
    },
    [engine],
  );

  // Platforms are checked against the longest train of the service lines (the mode's default without lines):
  // worked out once per drawing, not again on every move of the pointer while a track is drawn.
  const withTrains = useMemo(() => (doc ? withLineTrains(doc) : null), [doc]);
  // The draft with its end at the cursor (or the connection under it).
  const shown = useMemo(() => {
    if (!doc || !withTrains) return null;
    if (!draft) return { doc: withTrains, draftId: null };
    const end: Anchor | null = cursor?.conn
      ? cursor.conn.anchor
      : cursor
        ? { type: "free", x: cursor.at[0], y: cursor.at[1], level: draftLevel(draft) }
        : null;
    return { doc: { ...withTrains, tracks: [...doc.tracks, { ...draft, end }] }, draftId: draft.id };
  }, [doc, withTrains, draft, cursor]);

  const { view, checking, lastView, drawnView, loadAllTerrain } = useRailBuild({
    map,
    engine,
    ready,
    shown,
    streets,
    released,
    holding,
    draft,
    setError,
    loadUnder,
    fetchHeights,
    setStreets,
    source,
    frame,
    initial,
    resumed,
    onTopologyChange,
  });

  const { published, publication, linesStale, networkIssues, networkCheck, publish } = useRailPublish({
    engine,
    doc,
    calendar,
    prefValues,
    loadAllTerrain,
    onPublish,
    post,
    source,
  });

  const connLocal = useCallback(
    (a: Anchor): LocalConnection | null => {
      const c = lastView.current?.connections.find((x) => sameAnchor(x.anchor, a));
      if (!c) return null;
      const b = (c.bearing_deg * Math.PI) / 180;
      return { p: local(c.lonlat), dir: [Math.sin(b), Math.cos(b)] };
    },
    [local, lastView],
  );
  const leadMin = view ? Math.max(8, view.params.recommended_radius_m * 0.08) : 20;
  // The same rule while the design stays (the map handles follow it): the turnouts are read from the latest view.
  const minLead = useMemo<LeadRule>(
    () => ({
      min: leadMin,
      // Out of a turnout, a storage track's straight is the turnout's: trains run there at its speed.
      atTurnout: (a) => {
        const sv =
          a.type === "switch" ? lastView.current?.switches.find((x) => x.id === a.switch) : undefined;
        return sv ? Math.max(8, sv.radius_m * 0.08) : null;
      },
    }),
    [leadMin, lastView],
  );

  const lat = doc?.origin[1] ?? 50;
  const dragging = useRef<Dragging>(null);
  useRailMapLayers({
    map,
    engine,
    doc,
    view,
    sel,
    shown,
    tool,
    dragging,
    lat,
    levelColors,
    published,
    linesStale,
    otherStops,
    stationGroupingM,
  });
  // Someone else's railway waits while a track is half drawn.
  const busyTold = useRef(onBusy);
  busyTold.current = onBusy;
  useEffect(() => {
    busyTold.current?.(draft !== null);
  }, [draft]);
  useEffect(() => () => busyTold.current?.(false), []);

  // Other tools see these stations, so a bus stop placed next to one takes its name.
  useEffect(() => {
    if (doc && view) publishPlaces("rail", stationPlaces(doc, view));
  }, [doc, view]);

  /** Purpose: say what a click could not do ("warning"), or that something failed ("error"). */
  const say = useCallback(
    (m: string, kind: "warning" | "error" = "warning") => {
      post(kind, source, m);
    },
    [post, source],
  );

  const { pxToM, connectionAt, showHint, stationEndNear, trackEndAt } = useRailPicking({
    map,
    lat,
    local,
    lastView,
    doc,
    view,
    draft,
    tool,
    trackHintOn,
  });

  const latest = useRef<EditorState>({
    tool,
    doc,
    draft,
    sel,
    trackOpts,
    stationOpts,
    switchOpts,
    view,
    cursor,
    picking,
    stationGroupingM,
  });
  latest.current = {
    tool,
    doc,
    draft,
    sel,
    trackOpts,
    stationOpts,
    switchOpts,
    view,
    cursor,
    picking,
    stationGroupingM,
  };
  latestRef.current = latest.current;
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
    [say, setDoc, setNote],
  );
  useEffect(() => {
    const before = slipsBefore.current;
    const d = latest.current.doc;
    if (!before || !view || !d) return;
    slipsBefore.current = null;
    const next = remapSlips(d, before, view.crossings, local);
    if (next !== d) setDoc(next);
  }, [view, local, setDoc]);
  // The turnout the Turnout tool placed last, whose branch is drawn next (B097).
  const branchOf = useRef<Branch | null>(null);

  const startDraft = useCallback(
    (start: Anchor, d: Network, level: Track["level"], tracks: 1 | 2) => {
      const o = latest.current.trackOpts;
      setDraft(newTrack(d, start, { ...o, level, tracks }));
      setCursor(null);
      setSel(null);
    },
    [setDraft],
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
    [connLocal, minLead, setDoc, setDraft, lastView],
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

  useMapEditing({
    map,
    engine,
    latest,
    dragging,
    hold,
    say,
    setDoc,
    setSel,
    setTool,
    setNote,
    setDraft,
    setCursor,
    connectionAt,
    showHint,
    stationEndNear,
    trackEndAt,
    connLocal,
    finishDraft,
    pendingStub,
    startDraft,
    minLead,
    pxToM,
    showIssues,
    branchOf,
    editTracks,
    local,
  });

  useEditHandles({
    map,
    engine,
    view,
    // Several selected elements are set together in the panel, without handles.
    sel: sel?.more?.length ? null : sel,
    latest,
    dragging,
    hold,
    setDoc,
    setSel,
    connLocal,
    connectionAt,
    trackEndAt,
    minLead,
  });

  const anchorAt = (a: Anchor): [number, number] | null => connLocal(a)?.p ?? null;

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

  useEditorKeys({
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
  });

  const panelActions = useRailPanelActions({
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
  });

  const { osmImport, osmChanges, areaKey, takeoverNoImport, setTakeoverNoImport, takeOverFor } =
    useRailTakeover({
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
    });

  const sidePanel = doc && view && (
    <RailPanel
      takeover={
        tool === "takeover" && (
          <TakeoverPanel
            map={map}
            engine={ready ? engine.current : null}
            doc={doc}
            area={areaRings}
            areaKey={areaKey}
            fetchArea={fetchArea}
            onNoImport={setTakeoverNoImport}
            onTakeOver={takeOverFor(doc, view)}
          />
        )
      }
      doc={doc}
      view={view}
      tool={tool}
      sel={sel}
      draft={draft}
      trackOpts={trackOpts}
      stationOpts={stationOpts}
      switchOpts={switchOpts}
      error={error}
      existingRailways={existingRailways}
      actions={panelActions}
      extraIssues={networkIssues}
      osmChanges={
        osmImport && (
          <OsmChangesSection
            doc={doc}
            changes={osmChanges}
            onSelect={(id) => {
              setTool("select");
              panelActions.showIssue(null, id);
            }}
            onChecked={(c, every) => setDoc((d) => (d ? markChecked(d, c, osmImport, every) : d))}
          />
        )
      }
      drawnIssues={draft ? drawnView.current?.issues : undefined}
      checking={checking}
      service={{
        publication,
        publish: () => void publish(),
        networkCheck,
        picking,
        setPicking: pickFor,
        designValues,
        prefValues,
        calendar,
      }}
    />
  );

  // The notice that the railway leaves the project area, with its button, as a console line.
  useConsoleNotice(
    "rail.outsideArea",
    "warning",
    source,
    outsideArea ? t("aw.outside.railway") : null,
    onOpenArea ? [{ label: t("map.group.projectArea"), run: onOpenArea }] : [],
  );

  // Drawing a new turnout's branch says so, with the way out (Damascus test, B097).
  const hintKeyNow: MessageKey =
    tool === "track" && branching(draft, branchOf.current)
      ? "rail.hint.branch"
      : tool === "takeover" && takeoverNoImport
        ? "rail.takeover.noImport"
        : HINTS[tool];

  return (
    <>
      <RailToolPalette
        map={map}
        tool={tool}
        onTool={changeTool}
        tracksSelected={selectedTracks.length > 0}
        onJoin={joinTracksSelected}
      />
      <RailConsoleMessages
        source={source}
        hint={t(hintKeyNow)}
        starting={!ready && !error ? t("rail.starting") : null}
        error={error}
        streetNote={streetNote ?? null}
      />
      {issuesAt && <IssuePopover issues={issuesAt.issues} at={issuesAt.at} onClose={closeIssues} />}
      {panel ? sidePanel && createPortal(sidePanel, panel) : sidePanel}
    </>
  );
}
