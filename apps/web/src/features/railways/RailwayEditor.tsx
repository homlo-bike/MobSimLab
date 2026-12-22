import { outsideDrawings } from "../area/outside";
import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { useVehiclesOff } from "../../workspace/projectVehicles";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { tNow, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { fetchStreetTile } from "../street-lines/engine";
import { DEFAULT_LEVEL_COLORS } from "../../workspace/preferences";
import type { DelayShares, TileFetcher } from "../street-lines/types";
import type { StreetSetup } from "../street-setup/types";
import {
  autoLeads,
  turnoutFacingBranch,
  deleteElement,
  rememberIds,
  repairAnchors,
  emptyNetwork,
  isEmptyDrawing,
  newTrack,
  stationPlaces,
  resetSignals,
  kindOf,
  type LeadRule,
  type LocalConnection,
} from "./doc";
import { fitShape, type Shape, useShareSelection } from "../../collab/live";
import { useKeptOpts } from "./keptOpts";
import { labelElement } from "./editorDom";
import { shapeZooms, stationMarks } from "./stationMarks";
import {
  drawServiceLines,
  type LinePaths,
  publishedLinePaths,
  removeServiceLines,
  serviceLinePaths,
  serviceLineStops,
} from "./linePaths";
import {
  type Cursor,
  type Dragging,
  draftLevel,
  type EditorState,
  sameAnchor,
  type Selection,
  sigs,
  type Branch,
  branching,
} from "./editorState";
import { fetchRailArea, fetchRailOverview, fetchRailTile } from "./engine";
import { straightNeeds } from "./straightNeeds";
import {
  editorEngineInPage,
  keepEngine,
  type LoadedTiles,
  loadEditorEngine,
  type RailEditorEngine,
  takeKeptEngine,
} from "./editorEngine";
import {
  describeClash,
  groupOf,
  normaliseName,
  placeToPlaceM,
  renamePlace,
  STATION_GROUPING_M,
  uniqueName,
} from "../naming/names";
import { placesOtherThan, publishPlaces } from "../naming/registry";
import {
  drawRail,
  drawStorageLabels,
  drawTrackEnds,
  drawStationMarks,
  drawNeeds,
  NEEDS_LAYER,
  ensureRailLayers,
  setLevelColors,
  zoomNeedsRedraw,
  STATION_MARKS,
  removeRailLayers,
  showConnections,
} from "./mapLayers";
import { storageLabels } from "./storage";
import { freeTrackEnds, joinAtFreeEnds, type TrackEnd } from "./trackEnds";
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
import { dayEngineLines, type DayPublications, publishOptionsFrom } from "../timetables/railPublish";
import { DAY_TYPES } from "../../workspace/calendar";
import { useDayTypeLabel } from "../../workspace/dayTypeLabel";
import type { ServiceCalendar } from "../../workspace/calendar";
import type { Publication } from "./ServiceLinesPanel";
import type {
  Anchor,
  ConnectionView,
  CrossingView,
  EngineServiceLine,
  FeatureCollection,
  IssueView,
  LonLat,
  Network,
  NetworkFinding,
  OsmChange,
  PublishOptions,
  RailEngineLoader,
  RailMode,
  RailView,
  ServicePublication,
  SwitchChoice,
  TakeoverPlan,
  TakenTrack,
  Track,
  Level,
} from "./types";
import { doubleToSingles, editViewOf, joinSelected, remapSlips, type TrackEditResult } from "./trackEdit";
import {
  importRefreshed,
  markChecked,
  railAreaXml,
  slipsAt,
  takenTracks,
  takenWays,
  takeOver,
  takeOverWithPlan,
} from "./takeover";
import { OsmChangesSection } from "./OsmChangesSection";
import { osmImportNow, watchLiveData } from "../../geodata/projectData";
import { TakeoverPanel } from "./TakeoverPanel";
import type { Timetable } from "../journey-planner/types";
import { useEditHandles } from "./useEditHandles";
import { useEditorKeys } from "./useEditorKeys";
import { hintKey, trackHint, type TrackHint } from "./connectionHint";
import { parallelCorners } from "./parallelBranch";
import { pickConnection } from "./connectionPick";
import { useMapEditing } from "./useMapEditing";
import { IssuePopover, useSelectCursor } from "./IssuePopover";
import { drawingTiles } from "./drawingTiles";
import { joinEnds } from "./joinEnds";
import { useRailTiles } from "./useRailTiles";
import { fetchTerrainHeights, useTerrainHeights } from "./useTerrainHeights";
import { engineErrorText, engineTextNow } from "../../i18n/engine";
import { useCommentFocus } from "../comments/focus";
import {
  type ConsoleKind,
  useConsoleMessage,
  useConsoleNotice,
  useMessageConsole,
} from "../../shell/messageConsole";
import { RAIL_TOOL_CURSOR } from "./railCursor";
import { useMapCursor } from "../../map/mapCursor";

const HINTS: Record<RailTool, MessageKey> = {
  select: "rail.hint.select",
  station: "rail.hint.station",
  track: "rail.hint.track",
  turnout: "rail.hint.turnout",
  crossover: "rail.hint.crossover",
  signal: "rail.hint.signal",
  split: "layout.rail.hint.split",
  takeover: "rail.hint.takeover",
  changeover: "rail.hint.changeover",
  line: "rail.hint.line",
};

const NO_STOPS: readonly LonLat[] = [];
const NO_SETUPS: readonly StreetSetup[] = [];

/** Purpose: what a publication depends on: the drawing without its view-only parts. */
const publishKey = (d: Network) => JSON.stringify(d);

/** The last network check: the drawing it was made on (`publishKey`), its findings, running, or why it failed. */
interface NetCheck {
  key: string;
  findings: NetworkFinding[] | null;
  running: boolean;
  error: string | null;
}

type Published = {
  result: ServicePublication | null;
  /** The track topology of the build the lines were published on: places their trains on the drawn track. */
  topology?: unknown;
  /** The publication of every day type with lines (weekday is `result`). */
  byDay?: DayPublications;
  error: string | null;
  key: string;
};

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

/** The objects of the railway tool a comment chosen in the console can bring up. */
const RAIL_FOCUS = ["station", "track", "switch", "signal", "service-line"] as const;

/** The default calendar (its day types' usual peaks). */
const NO_CALENDAR: ServiceCalendar = {};

/**
 * The tool in hand of each open drawing (by `optsKey`). Undo and redo open the editor again from the drawing as
 * it was; the new editor takes the tool up from here and leaves the map where it is, instead of starting with
 * the Station tool and the map on the whole drawing (Syria test run, B039). An entry lasts while an editor of
 * that drawing is open, so opening the tool afresh starts as before.
 */
const inHand = new Map<string, { tool: RailTool; open: number; mode?: RailMode }>();

/**
 * Purpose: the drawing with `mode` as the mode for new stations and tracks. What is already drawn keeps its
 * railway system: elements that followed the old network mode get it as their own.
 * Inputs: the drawing, the mode, and the engine's view when there is one (the mode each element was built in).
 */
function withNewMode(doc: Network, mode: RailMode, view?: RailView | null): Network {
  const tm = new Map(view?.tracks.map((t) => [t.id, t.mode]));
  const sm = new Map(view?.stations.map((st) => [st.id, st.mode]));
  const pin = (own: RailMode | null | undefined, built: RailMode | undefined) => {
    const m = own ?? built ?? doc.mode;
    return m === mode ? null : m;
  };
  return {
    ...doc,
    mode,
    params: null,
    train_length_m: null,
    stations: doc.stations.map((st) => ({ ...st, mode: pin(st.mode, sm.get(st.id)) })),
    tracks: doc.tracks.map((t) => ({ ...t, mode: pin(t.mode, tm.get(t.id)) })),
  };
}

/** Purpose: the options for new tracks in a drawing nothing is remembered for: electrified like its last track. */
function likeLastTrack(doc: Network | null): NewTrackOpts {
  const last = doc?.tracks.reduce<Track | null>((a, t) => (!a || t.id > a.id ? t : a), null);
  return last ? { ...NEW_TRACK, power: last.power } : NEW_TRACK;
}

const NEW_TRACK: NewTrackOpts = { tracks: 2, level: "street", power: "auto", use: "running" };
const NEW_STATION: NewStationOpts = { level: "street", sides: 0, islands: 1 };
// One turnout by default, also on double track: the double junction is a tick away (Damascus test: the first
// click on a double track gave a double junction where a siding was wanted).
const NEW_SWITCH: NewSwitchOpts = { junction: false, scissors: false, element: null };

/**
 * Purpose: railway design tool (ADR-0030, ADR-0033), laid out like the railways tab of the line
 * and track drawing mockup. The planner places stations, draws tracks between their connection
 * points, and places catalogue switches; the engine fits curves, levels and ramps, draws
 * everything to scale and checks the design live.
 * Side effects: adds layers, markers and handlers to the map while mounted.
 */
/** How long the edits must pause before the whole network's checks are built, ms. */
const CHECKS_PAUSE_MS = 350;
/** How much nearer (px) one line of a double track's end must be than the whole end to be picked instead. */
const LINE_END_PX = 4;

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
  const dayLabel = useDayTypeLabel();
  const engine = useRef<RailEditorEngine | null>(null);
  /** Slips OSM tags at the diamonds of the tracks just taken over: put in once a build shows the crossings. */
  const pendingSlips = useRef<{ track: number; slips: TakeoverPlan["slips"] } | null>(null);
  // Catalogue trains the project does not use (Project preferences → Vehicles).
  const vehiclesOff = useVehiclesOff();
  const [ready, setReady] = useState(false);
  // The OSM rail tool found no OSM import, so its hint says that instead of "the railways are shown" (O25).
  const [takeoverNoImport, setTakeoverNoImport] = useState(false);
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
  // The project's current OpenStreetMap import: once it is refreshed, what changed under taken-over tracks is listed.
  const osmImport = useSyncExternalStore((f) => watchLiveData(() => f()), osmImportNow, osmImportNow);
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
  const [published, setPublished] = useState<Published | null>(null);
  // The last network check of the service lines on the track, for the drawing it was made on.
  const [netCheck, setNetCheck] = useState<NetCheck | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  // The tiles in the engine (`useRailTiles`), kept with it.
  const loadedTiles = useRef<LoadedTiles>({ keys: new Set(), rails: null });
  useEffect(() => {
    let alive = true;
    // The engine of the editor just closed on this project (a scenario chosen, undo, redo) is taken over with
    // what it loaded; a worker's only, as tests load their own.
    const keepKey = !loadEngine && optsKey && typeof Worker !== "undefined" ? optsKey : null;
    const kept = keepKey ? takeKeptEngine(keepKey) : null;
    if (kept) {
      engine.current = kept.engine;
      loadedTiles.current = kept.tiles;
      setReady(true);
    } else
      (loadEngine ? loadEngine().then(editorEngineInPage) : loadEditorEngine())
        .then((e) => {
          if (!alive) return e.dispose();
          engine.current = e;
          setReady(true);
        })
        .catch((err) => setError(tNow("rail.engineFailed", { error: engineErrorText(err) })));
    return () => {
      alive = false;
      const e = engine.current;
      engine.current = null;
      if (e && keepKey) keepEngine(keepKey, e, loadedTiles.current);
      else e?.dispose();
    };
  }, [loadEngine, optsKey]);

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
  const local = useCallback((ll: LonLat): [number, number] => {
    const d = docRef.current;
    return engine.current && d ? engine.current.toLocal(d.origin, ll) : [0, 0];
  }, []);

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

  // The engine builds away from the page and answers later: the view is of the last build that came back,
  // which is the drawing as it was a moment ago while a newer build is under way.
  const [view, setView] = useState<RailView | null>(null);
  // Whether the last build asked for has not come back: the counts of errors and warnings are then of the
  // drawing before the last edit, and say so instead of a few seconds of wrong numbers (Syria test).
  const [checking, setChecking] = useState(false);
  const builds = useRef(0);
  // The last full build's view: a quick build shows its checks until the next full one.
  const fullView = useRef<RailView | null>(null);
  useEffect(() => {
    const e = engine.current;
    if (!ready || !shown || !e) return;
    const n = ++builds.current;
    setChecking(true);
    const done = () => n === builds.current && setChecking(false);
    // While something is dragged or a track is drawn, the geometry only: the whole network's checks on every
    // step made dragging and drawing lag (Damascus, Hijaz). The full build follows when it ends.
    const quick = holding.current || shown.draftId !== null;
    const shownFull = (v: RailView) => {
      setError(null);
      setView(v.quick ? withChecksOf(v, fullView.current) : v);
      if (!v.quick) fullView.current = v;
    };
    // The pause before the full build, cleared when the quick build already brought the checks.
    const pause: { t?: ReturnType<typeof setTimeout> } = {};
    // Any other edit shows its geometry from a quick build first, and its checks when the full build behind it
    // comes back: the map took a second to follow each click on a large drawing (Hijaz, 17 Dec).
    if (!quick)
      e.build(shown.doc, shown.draftId, false, true).then(
        (v) => {
          if (engine.current !== e || !v || n !== builds.current) return;
          // An engine that builds in full anyway (in the page) answered with the checks: nothing to wait for.
          if (!v.quick) {
            clearTimeout(pause.t);
            done();
            shownFull(v);
            return;
          }
          setView(withChecksOf(v, fullView.current));
        },
        () => {},
      );
    // While drawing or dragging, only the part the pointer moves is built when it can be (partBuild.ts).
    const full = () =>
      e.build(shown.doc, shown.draftId, false, quick, quick).then(
        (v) => {
          done();
          // Null: a newer build was asked for before this one started.
          if (engine.current !== e || !v) return;
          shownFull(v);
        },
        (err: unknown) => {
          done();
          if (engine.current !== e) return;
          setError(engineErrorText(err));
          setView(null);
        },
      );
    if (quick) {
      void full();
      return;
    }
    // The checks once the edits pause: clicks in a row do not each wait for the whole network's checks.
    pause.t = setTimeout(() => void full(), CHECKS_PAUSE_MS);
    return () => clearTimeout(pause.t);
    // `streets` changes when new streets arrive; the engine holds them. `released`: a drag ended, so the
    // drawing is built in full.
  }, [ready, shown, streets, released]);
  // The streets and existing railways under the whole drawing load, not only where the map has been (B082).
  useEffect(() => {
    if (view) loadUnder(drawingTiles(view));
  }, [view, loadUnder]);
  const lastView = useRef<RailView | null>(null);
  if (view) lastView.current = view;
  // The checks of the drawing as it stood before a track was started: while one is drawn, its
  // loose end and the turnout it leaves were counted as errors in the top bar for a few seconds,
  // and gone again when it was finished (Damascus test, B098).
  const drawnView = useRef<RailView | null>(null);
  if (view && !draft && !checking) drawnView.current = view;

  const { terrainError, retryTerrain, loadAllTerrain } = useTerrainHeights({
    engine,
    view,
    draft,
    fetchHeights,
    setStreets,
  });
  // Terrain that did not load, with its Retry button, as a console line.
  useConsoleNotice(
    "rail.terrain",
    "warning",
    source,
    terrainError ? t("rail.terrainFailed", { reason: terrainError }) : null,
    [{ label: t("save.retry"), run: retryTerrain }],
  );

  // A saved drawing opens with the map on it, unless the map is to stay where it is.
  const framed = useRef(!frame || initial === null || resumed.current);
  useEffect(() => {
    if (framed.current || !map || !view) return;
    framed.current = true;
    if (view.bbox)
      map.fitBounds(
        [
          [view.bbox[0], view.bbox[1]],
          [view.bbox[2], view.bbox[3]],
        ],
        { padding: 60, duration: 0, maxZoom: 17 },
      );
  }, [map, view]);

  // Share the topology with the street line tool when the level crossings change (not while drawing).
  const topologyChanged = useRef(onTopologyChange);
  topologyChanged.current = onTopologyChange;
  const crossingsKey = view && shown?.draftId === null ? JSON.stringify(view.level_crossings) : null;
  useEffect(() => {
    const e = engine.current;
    if (crossingsKey === null || !e) return;
    let latest = true;
    void e.topology().then(
      (topology) => {
        if (latest && engine.current === e) topologyChanged.current?.(topology);
      },
      () => undefined,
    );
    return () => {
      latest = false;
    };
  }, [crossingsKey]);

  const connLocal = useCallback(
    (a: Anchor): LocalConnection | null => {
      const c = lastView.current?.connections.find((x) => sameAnchor(x.anchor, a));
      if (!c) return null;
      const b = (c.bearing_deg * Math.PI) / 180;
      return { p: local(c.lonlat), dir: [Math.sin(b), Math.cos(b)] };
    },
    [local],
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
    [leadMin],
  );

  // Layers.
  const lat = doc?.origin[1] ?? 50;
  useEffect(() => {
    if (!map) return;
    ensureRailLayers(map, lat);
    return () => removeRailLayers(map);
  }, [map, lat]);
  // The level colours, on the layers just made (the effect above runs first) and when the project changes them.
  useEffect(() => {
    if (map) setLevelColors(map, levelColors ?? DEFAULT_LEVEL_COLORS);
  }, [map, levelColors]);
  const selection: FeatureCollection = useMemo(() => {
    const features = [
      ...(view?.layers.tracks.features ?? []),
      ...(view?.layers.signals.features ?? []).filter((f) => f.geometry.type === "LineString"),
      ...(view?.layers.markers.features ?? []).filter((f) => f.properties.kind === "changeover"),
    ].filter((f) => sel && (f.properties.ref === sel.id || !!sel.more?.includes(f.properties.ref as number)));
    return { type: "FeatureCollection", features };
  }, [view, sel]);
  useEffect(() => {
    if (map && view && engine.current && map.getSource("rd-tracks"))
      drawRail(map, engine.current.layers, view, selection);
  }, [map, view, selection]);
  // Rails, masts and wires are handed to the map only once it is zoomed in far enough to show them: zooming in
  // that far draws them.
  const drawnWith = useRef({ view, selection });
  drawnWith.current = { view, selection };
  useEffect(() => {
    if (!map) return;
    let before = map.getZoom();
    const onZoom = () => {
      const now = map.getZoom();
      const { view: v, selection: s } = drawnWith.current;
      if (zoomNeedsRedraw(before, now) && v && engine.current && map.getSource("rd-tracks"))
        drawRail(map, engine.current.layers, v, s);
      before = now;
    };
    map.on("zoomend", onZoom);
    return () => void map.off("zoomend", onZoom);
  }, [map]);
  // The selected element is shown to the others in the project, outlined on their maps (10 §1.2 presence).
  const shared = useMemo(() => {
    if (!sel || !doc || !view) return null;
    const kind = kindOf(doc, sel.id, sigs(view));
    // Changeover points are not among the objects others see or comment on.
    if (!kind || kind === "changeover") return null;
    const ids = new Set([sel.id, ...(sel.more ?? [])]);
    const features = (["tracks", "platforms", "signals"] as const).flatMap((l) =>
      view.layers[l].features.filter((f) => ids.has(f.properties.ref as number)),
    );
    const shape = features.length ? fitShape({ type: "FeatureCollection", features } as Shape) : null;
    const object = { type: kind, id: String(sel.id) };
    return { selected: { object, shape }, key: `${kind}:${sel.id}:${JSON.stringify(shape)}` };
  }, [sel, doc, view]);
  useShareSelection(shared?.selected ?? null, shared?.key ?? "");
  // Someone else's railway waits while a track is half drawn.
  const busyTold = useRef(onBusy);
  busyTold.current = onBusy;
  useEffect(() => {
    busyTold.current?.(draft !== null);
  }, [draft]);
  useEffect(() => () => busyTold.current?.(false), []);
  useEffect(() => {
    if (!map || !view || !doc || !map.getSource("rd-tracks")) return;
    drawStorageLabels(
      map,
      storageLabels(doc, view, (role, n) =>
        t("rail.storageLabel", { role: t(role ? `rail.storageRole.${role}` : "rail.storage"), n }),
      ),
    );
  }, [map, view, doc, t]);
  // What the track drawn or selected needs room for, with the lengths: the straight out of a station or turnout,
  // the turnouts and the ramps (Homlo asked why turnouts and station exits need such long straights).
  useEffect(() => {
    if (!map || !view || !shown || !map.getSource(NEEDS_LAYER)) return;
    const ids =
      shown.draftId !== null
        ? [shown.draftId]
        : sel && kindOf(shown.doc, sel.id) === "track"
          ? [sel.id, ...(sel.more ?? [])]
          : [];
    drawNeeds(
      map,
      straightNeeds(shown.doc, view, ids, (kind, m) => t(`rail.need.${kind}`, { m })),
    );
  }, [map, view, shown, sel, t]);
  useEffect(() => {
    if (map) showConnections(map, tool === "track" || dragging.current?.kind === "end");
  }, [map, tool, view]);
  // The service lines on the map, like street lines: the tracks each line's trains use (from the last
  // publication, faded once the drawing changed) and its stops numbered in calling order.
  const linePaths = useMemo(
    () =>
      doc && view && published?.result
        ? serviceLinePaths(doc, view, published.result.section_trains ?? [], published.topology ?? null)
        : null,
    [doc, view, published],
  );
  const marks = useMemo(
    () =>
      view && doc
        ? stationMarks(
            view.stations,
            doc.lines ?? [],
            otherStops,
            stationGroupingM,
            sel?.id ?? null,
            doc.stations,
          )
        : null,
    [view, doc, otherStops, stationGroupingM, sel],
  );
  const lineStops = useMemo(
    () =>
      doc && view
        ? serviceLineStops(doc, view, shapeZooms(marks))
        : { type: "FeatureCollection" as const, features: [] },
    [doc, view, marks],
  );
  const linesStale = !!doc && !!published && published.key !== publishKey(doc);
  useEffect(() => {
    if (map && map.getSource("rd-tracks")) drawServiceLines(map, linePaths, lineStops, linesStale);
  }, [map, linePaths, lineStops, linesStale]);
  useEffect(() => {
    if (!map) return;
    return () => {
      if (map.getStyle?.()) removeServiceLines(map);
    };
  }, [map]);
  useEffect(() => {
    if (!map) return;
    map.doubleClickZoom.disable();
    return () => map.doubleClickZoom.enable();
  }, [map]);
  useMapCursor(map, "tool", RAIL_TOOL_CURSOR[tool]);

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

  const pxToM = useCallback(
    (px: number) => {
      if (!map) return px;
      const z = map.getZoom();
      return (px * 78271.517 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
    },
    [map, lat],
  );

  // How many connection points the last `connectionAt` found under the pointer.
  const underPointer = useRef(0);
  const connectionAt = useCallback(
    (
      pt: { x: number; y: number },
      wantTracks: number | null,
      from: [number, number] | null = null,
      not: Anchor | null = null,
    ): ConnectionView | null => {
      if (!map) return null;
      // Found by where the points are, not by what the map has drawn: a click right after a station was
      // placed or the tool was chosen comes before the map has drawn its points, and landed on the bare map.
      // The reach is the drawn point (radius 5 px, 7 for a double track, 2 of outline) plus 9 px.
      const conns = lastView.current?.connections ?? [];
      const found = conns.filter((c) => {
        if (wantTracks !== null && c.tracks !== wantTracks) return false;
        // The point a track being drawn starts from is no place for it to end.
        if (not && sameAnchor(c.anchor, not)) return false;
        const p = map.project(c.lonlat);
        const reach = 9 + (c.tracks === 2 ? 7 : 5) + 2;
        return Math.abs(p.x - pt.x) <= reach && Math.abs(p.y - pt.y) <= reach;
      });
      const unique = found;
      underPointer.current = found.length;
      return pickConnection(
        unique.map((c) => {
          const p = map.project(c.lonlat);
          return { c, px: Math.hypot(p.x - pt.x, p.y - pt.y), at: local(c.lonlat) };
        }),
        conns,
        from,
      );
    },
    [map, local],
  );

  // The station tracks the next click joins, named beside the pointer where connection points overlap.
  const [hint, setHint] = useState<TrackHint | null>(null);
  const showHint = useCallback(
    (taken: ConnectionView | null) => {
      const next = trackHintOn
        ? trackHint(
            taken,
            underPointer.current,
            (id) => lastView.current?.stations.find((s) => s.id === id)?.name ?? "",
          )
        : null;
      setHint((cur) => (hintKey(cur) === hintKey(next) ? cur : next));
    },
    [trackHintOn],
  );
  const hintMarker = useRef<Marker | null>(null);
  const hintText = hint
    ? t(hint.tracks.length > 1 ? "rail.under.tracks" : "rail.under.track", {
        station: hint.station || t("rail.under.station"),
        a: hint.tracks[0] ?? 0,
        b: hint.tracks[hint.tracks.length - 1] ?? 0,
      })
    : null;
  useEffect(() => {
    hintMarker.current?.remove();
    hintMarker.current = null;
    if (!map || !hint || !hintText) return;
    const el = labelElement(hintText);
    el.dataset.trackHint = "";
    hintMarker.current = new Marker({ element: el, anchor: "top-left", offset: [14, 10] })
      .setLngLat(hint.lonlat)
      .addTo(map);
    return () => {
      hintMarker.current?.remove();
      hintMarker.current = null;
    };
  }, [map, hint, hintText]);
  // The hint belongs to the track tool and to the pointer over the map.
  useEffect(() => {
    setHint(null);
  }, [tool, draft?.id]);
  useEffect(() => {
    if (!map) return;
    const off = () => setHint(null);
    map.on("mouseout", off);
    return () => {
      map.off("mouseout", off);
    };
  }, [map]);

  // Whether a station end with connections for `wantTracks` tracks is within `px` of a click that hit
  // none, to warn instead of starting or ending a track that joins nothing there.
  const stationEndNear = useCallback(
    (pt: { x: number; y: number }, px: number, wantTracks: number): boolean => {
      if (!map) return false;
      return (lastView.current?.connections ?? []).some((c) => {
        if (c.anchor.type !== "station" || c.tracks !== wantTracks) return false;
        const p = map.project(c.lonlat);
        return Math.hypot(p.x - pt.x, p.y - pt.y) <= px;
      });
    },
    [map],
  );

  // Free ends of the drawn tracks: snap points for new tracks, like the stations' connection points.
  const trackEnds = useMemo(
    () => (doc && view ? freeTrackEnds(doc, view, draft?.id ?? null) : []),
    [doc, view, draft?.id],
  );
  const trackEndsRef = useRef<TrackEnd[]>(trackEnds);
  trackEndsRef.current = trackEnds;
  useEffect(() => {
    if (map && map.getSource("rd-track-ends")) drawTrackEnds(map, trackEnds);
  }, [map, trackEnds]);
  const trackEndAt = useCallback(
    (pt: { x: number; y: number }, wantTracks: number | null): TrackEnd | null => {
      if (!map) return null;
      let best: { e: TrackEnd; d: number } | null = null;
      for (const e of trackEndsRef.current) {
        // A whole end of the other number of tracks too: a single track drawn to a double track's middle snap point,
        // or a double track to a single track's end, merges into it (Homlo, 18 Dec 2026). One line of a double
        // track's end only for a single track.
        if (wantTracks !== null && e.line !== undefined && wantTracks !== 1) continue;
        const p = map.project(e.lonlat);
        const d = Math.hypot(p.x - pt.x, p.y - pt.y);
        // One line of a double track's end only when the click is clearly on it: zoomed out, the lines are a
        // pixel apart, and a click on the end took one of them, so a double track drawn on from there became a
        // single track 2 m beside the end that joined nothing (Syria test, 17 Dec).
        const rank = d + (e.line === undefined ? 0 : LINE_END_PX);
        if (d <= 10 && (!best || rank < best.d)) best = { e, d: rank };
      }
      return best?.e ?? null;
    },
    [map],
  );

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
  const dragging = useRef<Dragging>(null);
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
    [connLocal, minLead, setDoc, setDraft],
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

  // Stations as dots, symbols and markers with their names, by class (map/stopRules): names are map labels
  // that appear by zoom and never overlap.
  useEffect(() => {
    if (map && marks && map.getSource(STATION_MARKS)) drawStationMarks(map, marks);
  }, [map, marks]);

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

  // After a take-over, the slips OSM tags go into the diamonds the first build with the new tracks finds.
  useEffect(() => {
    const p = pendingSlips.current;
    if (!p || !view || !view.tracks.some((x) => x.id === p.track)) return;
    pendingSlips.current = null;
    const add = slipsAt(view, p.slips);
    if (add.length) setDoc((d) => (d ? { ...d, slips: [...(d.slips ?? []), ...add] } : d));
  }, [view, setDoc]);

  // A comment chosen in the console's Comments tab: select its station, track, switch or signal and bring the map
  // onto it; for a service line, the select tool, whose panel opens the line and fits the map to it.
  const { focus: railFocus, done: railFocusDone } = useCommentFocus(RAIL_FOCUS);
  useEffect(() => {
    if (!railFocus || !view || !doc) return;
    if (railFocus.type === "service-line") {
      if (tool !== "select" && tool !== "line") toolChange.current("select");
      return;
    }
    railFocusDone(railFocus.n);
    const id = Number(railFocus.id);
    if (!Number.isFinite(id)) return;
    if (tool !== "select") toolChange.current("select");
    setSel({ id });
    const centre = (t?: { centre: LonLat[] }) => (t ? t.centre[Math.floor(t.centre.length / 2)] : undefined);
    const place =
      railFocus.type === "station"
        ? view.stations.find((x) => x.id === id)?.lonlat
        : railFocus.type === "track"
          ? centre(view.tracks.find((x) => x.id === id))
          : railFocus.type === "switch"
            ? centre(view.tracks.find((x) => x.id === view.switches.find((w) => w.id === id)?.track))
            : view.signals.find((x) => x.id === id)?.lonlat;
    if (place && map) map.easeTo({ center: place, zoom: Math.max(map.getZoom(), 16) });
  }, [railFocus, railFocusDone, view, doc, tool, map]);

  // Publishing: plan the service lines on the drawn track (timetable planner) for the journey planner. It runs
  // in steps (build the track, then each day type with lines), letting the page draw the progress bar between
  // them, and ends with what came out or why it failed.
  const [publishing, setPublishing] = useState<{ step: string; index: number; steps: number } | null>(null);
  /**
   * Purpose: the network check of the service lines (weekday, else the first day type with lines) on the
   * track as drawn: both directions on the track of their direction, turning at the terminals, places to pass.
   * Its findings go to the checks. `built`: the engine has just built this drawing.
   */
  /**
   * Purpose: send the network check's findings to the message console (App settings), with what each is about
   * (line operation or capacity): an error as an error, a warning as a warning, a note as a suggestion. Nothing
   * while it is off.
   */
  const postFindings = (findings: readonly NetworkFinding[]) => {
    for (const f of findings) {
      const layer = tNow(f.layer === 3 ? "rail.netcheck.layer3" : "rail.netcheck.layer2");
      const kind = f.severity === "error" || f.severity === "warning" ? f.severity : "suggestion";
      post(kind, source, `${layer} · ${engineTextNow(f)}`);
    }
  };
  const checkNetwork = async (built = false) => {
    const e = engine.current;
    if (!e || !doc) return;
    const key = publishKey(doc);
    const day = DAY_TYPES.find((d) => dayEngineLines(doc, d, calendar, prefValues).length > 0) ?? "weekday";
    const lines = dayEngineLines(doc, day, calendar, prefValues);
    setNetCheck({ key, findings: null, running: true, error: null });
    try {
      if (!built) await e.build(doc, null, true);
      const findings = await e.networkCheck(lines);
      setNetCheck({ key, findings, running: false, error: null });
      postFindings(findings);
    } catch (err) {
      const error = engineErrorText(err);
      setNetCheck({ key, findings: null, running: false, error });
      post("error", source, tNow("rail.netcheck.failed", { error }));
    }
  };
  const publish = async () => {
    const e = engine.current;
    if (!e || !doc || publishing) return;
    const days = DAY_TYPES.filter((d) => dayEngineLines(doc, d, calendar, prefValues).length > 0);
    const steps = 1 + Math.max(1, days.length);
    const paint = () => new Promise<void>((r) => setTimeout(r, 0));
    let next: Published;
    try {
      setPublishing({ step: tNow("capacity.building"), index: 1, steps });
      await paint();
      // The engine plans on its last build: build the drawing without a draft first.
      await e.build(doc, null, true);
      // Gradients slow trains or stall them: every ground height the drawing needs loads before planning, and
      // a publish whose heights did not load stops with the reason instead of planning as if on flat ground.
      // Say what it waits for: a slow terrain source took 45 s and the panel looked stuck (Syria test, B085).
      setPublishing({ step: tNow("schematic.row.elevationLoading"), index: 1, steps });
      await paint();
      const terrainFailed = await loadAllTerrain(e, () => e.build(doc, null, true));
      if (terrainFailed) throw new Error(tNow("rail.publishTerrainFailed", { reason: terrainFailed }));
      // The network check comes with every publish: it says why a line cannot run as asked.
      await checkNetwork(true);
      // Every day type with its own times and the calendar's peaks; the journey planner takes the weekday. The
      // planner runs in a worker per day type where there are workers, all at once, so the page stays responsive
      // while it plans and the day types are planned side by side (four in a third of the time on four cores).
      const plan = (lines: EngineServiceLine[], day: string, options: PublishOptions) =>
        e.publishLines(lines, day, options);
      const toPlan = days.length ? days : (["weekday"] as const);
      const inWorkers = toPlan.map((day) =>
        plan(dayEngineLines(doc, day, calendar, prefValues), day, publishOptionsFrom(prefValues)),
      );
      // A failed day type is reported once it is reached, in order; the others are not left unhandled meanwhile.
      inWorkers.forEach((p) => p.catch(() => {}));
      const byDay: DayPublications = {};
      for (const [i, day] of toPlan.entries()) {
        setPublishing({
          step: `${tNow("rail.line.publish")} · ${dayLabel(day)}`,
          index: i + 2,
          steps,
        });
        await paint();
        byDay[day] = await inWorkers[i]!;
      }
      const result =
        byDay.weekday ??
        (await plan(
          dayEngineLines(doc, "weekday", calendar, prefValues),
          "weekday",
          publishOptionsFrom(prefValues),
        ));
      byDay.weekday = result;
      postFindings(result.checks ?? []);
      next = { result, byDay, error: null, key: publishKey(doc), topology: await e.topology() };
      const allDays = Object.values(byDay).flatMap((p) => p?.section_trains ?? []);
      onPublish?.(result.timetable, publishedLinePaths(doc, allDays, next.topology ?? null));
    } catch (err) {
      next = { result: null, error: engineErrorText(err), key: publishKey(doc) };
      onPublish?.(null);
    } finally {
      setPublishing(null);
    }
    setPublished(next);
  };
  const publication: Publication | null = published
    ? {
        result: published.result,
        ...(published.byDay ? { byDay: published.byDay } : {}),
        error: published.error,
        stale: !!doc && published.key !== publishKey(doc),
        running: publishing,
      }
    : publishing
      ? { result: null, error: null, stale: false, running: publishing }
      : null;

  // The network check's findings and those of the last publication, while they are of this drawing.
  const netFresh = !!doc && !!netCheck && netCheck.key === publishKey(doc);
  const networkIssues: IssueView[] = [
    ...((netFresh && netCheck?.findings) || []),
    ...((published?.result && !linesStale && published.result.checks) || []),
  ].map((f) => ({
    severity: f.severity,
    text: f.text,
    msg: f.msg ?? null,
    at: null,
    ref_id: f.ref_id,
    layer: f.layer,
  }));
  // The two turnouts made for an OSM three-way switch, for the planner to check.
  for (const w of doc?.switches ?? [])
    if (w.osm_three_way)
      networkIssues.push({
        severity: "info",
        text: t("rail.takeover.threeWay"),
        msg: null,
        at: null,
        ref_id: w.id,
      });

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
      const r = renamePlace(
        `rail:${id}`,
        name,
        [...placesOtherThan("rail"), ...stationPlaces(doc, view)],
        stationGroupingM,
      );
      const members = new Set(r.members.filter((m) => m.startsWith("rail:")).map((m) => Number(m.slice(5))));
      members.add(id);
      setDoc({ ...doc, stations: doc.stations.map((s) => (members.has(s.id) ? { ...s, name: r.name } : s)) });
      setNote(describeClash(r, stationGroupingM), "warning");
    },
    namePartners: (id: number) => {
      if (!doc) return [];
      const places = [...placesOtherThan("rail"), ...stationPlaces(doc, view)];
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
      const places = [...placesOtherThan("rail"), ...stationPlaces(doc, view)];
      const name = uniqueName(st.name, places, new Set([`rail:${id}`]));
      setDoc({
        ...doc,
        stations: doc.stations.map((s) => (s.id === id ? { ...s, name, separate: true } : s)),
      });
    },
    showIssue: (at: LonLat | null, ref: number | null) => {
      if (ref) setSel({ id: ref });
      // Without a place of its own, the check is shown at the station or track it is about.
      const track = ref ? view?.tracks.find((x) => x.id === ref) : undefined;
      const place =
        at ??
        (ref
          ? (view?.stations.find((x) => x.id === ref)?.lonlat ??
            (track ? track.centre[Math.floor(track.centre.length / 2)] : undefined) ??
            null)
          : null);
      if (place && map) map.easeTo({ center: place, zoom: Math.max(map.getZoom(), 16) });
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
      if (points.length === 1)
        return void map.easeTo({ center: points[0]!, zoom: Math.max(map.getZoom(), 16) });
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
    fit: () => {
      const b = view?.bbox;
      if (b && map)
        map.fitBounds(
          [
            [b[0], b[1]],
            [b[2], b[3]],
          ],
          { padding: 60 },
        );
    },
  };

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
  }, [taken, ready, areaKey, fetchArea]);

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
            onTakeOver={async (lines, mode, plan) => {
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
                  joined = await joinEnds(r.doc, e, r.ids);
                } catch {
                  joined = null;
                }
              const ids = joined ? joined.ids : r.ids;
              setDoc(joined ? joined.doc : r.doc);
              setSel(ids.length ? { id: ids[0]!, more: ids.slice(1) } : null);
              setTool("select");
              if (plan?.slips.length && ids.length)
                pendingSlips.current = { track: ids[0]!, slips: plan.slips };
              const km = lines.reduce((s, l) => s + l.length_m, 0) / 1000;
              const done = t("rail.takeover.done", { count: lines.length, km: km.toFixed(1) });
              const places = r.made
                ? ` ${t("rail.takeover.donePlaces", { stations: r.made.stations, switches: r.made.switches })}` +
                  (r.made.leftOut.length
                    ? ` ${t("rail.takeover.noRoom", { names: r.made.leftOut.join(", ") })}`
                    : "")
                : "";
              const joins =
                joined && joined.made.joined + joined.made.switches > 0
                  ? ` ${t("rail.joinEnds.done", { joined: joined.made.joined, switches: joined.made.switches })}`
                  : "";
              setNote(done + places + joins, "tool");
            }}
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
        networkCheck: {
          run: () => void checkNetwork(),
          running: !!netCheck?.running,
          error: netFresh ? (netCheck?.error ?? null) : null,
          findings: netFresh && netCheck?.findings ? netCheck.findings.length : null,
        },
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

/**
 * Purpose: send what the railway tool shows while it holds (the hint for the tool, the engine starting, an error)
 * to the message console when it changes.
 */
function RailConsoleMessages({
  source,
  hint,
  starting,
  error,
  streetNote,
}: {
  source: string;
  hint: string;
  starting: string | null;
  error: string | null;
  /** Why the streets around did not load, or where they are missing. */
  streetNote: string | null;
}) {
  useConsoleMessage("tool", source, hint);
  useConsoleMessage("system", source, starting);
  useConsoleMessage("error", source, error);
  useConsoleMessage("warning", source, streetNote);
  return null;
}

/**
 * Purpose: a quick build's view (geometry only) with the checks of the last full build: its issues and their
 * counts, signals, level crossings, street running and joins to existing railways, so they do not drop out and
 * come back with every drag step. Inputs: the quick view and the last full one (null: none yet). Output: the view.
 */
export function withChecksOf(v: RailView, full: RailView | null): RailView {
  if (!full) return v;
  return {
    ...v,
    issues: full.issues,
    counts: { ...v.counts, errors: full.counts.errors, warnings: full.counts.warnings },
    signals: full.signals,
    level_crossings: full.level_crossings,
    street_running: full.street_running,
    existing_joins: full.existing_joins,
  };
}
