import { outsideDrawings } from "../area/outside";
import { type Map as MapLibreMap } from "maplibre-gl";
import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tNow, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { fetchStreetTile } from "../street-lines/engine";
import type { DelayShares, TileFetcher } from "../street-lines/types";
import type { StreetSetup } from "../street-setup/types";
import { stationPlaces, type LeadRule, type LocalConnection } from "./doc";
import { useKeptOpts } from "./keptOpts";
import { type LinePaths } from "./linePaths";
import {
  type Cursor,
  type Dragging,
  draftLevel,
  type EditorState,
  sameAnchor,
  type Selection,
  branching,
} from "./editorState";
import { fetchRailArea, fetchRailOverview, fetchRailTile } from "./engine";
import { STATION_GROUPING_M } from "../naming/names";
import { publishPlaces } from "../naming/registry";
import { RailPanel, type NewStationOpts, type NewSwitchOpts, type NewTrackOpts } from "./RailPanel";
import { RailToolPalette } from "./RailToolPalette";
import { withLineTrains } from "./serviceLines";
import type { ServiceCalendar } from "../../workspace/calendar";
import type {
  Anchor,
  FeatureCollection,
  LonLat,
  Network,
  RailEngineLoader,
  RailView,
  SwitchChoice,
  Level,
} from "./types";
import { markChecked } from "./takeover";
import { OsmChangesSection } from "./OsmChangesSection";
import { TakeoverPanel } from "./TakeoverPanel";
import { boxRing, mapViewBox } from "../area/viewBox";
import type { Bbox } from "../area/drawnBox";
import type { Timetable } from "../journey-planner/types";
import { useEditHandles } from "./useEditHandles";
import { useEditorKeys } from "./useEditorKeys";
import { useMapEditing } from "./useMapEditing";
import { IssuePopover } from "./IssuePopover";
import { useRailTiles } from "./useRailTiles";
import { fetchTerrainHeights } from "./useTerrainHeights";
import { type ConsoleKind, useConsoleNotice, useMessageConsole } from "../../shell/messageConsole";
import {
  HINTS,
  likeLastTrack,
  NEW_STATION,
  NEW_SWITCH,
  NO_CALENDAR,
  NO_SETUPS,
  NO_STOPS,
} from "./railEditorDefaults";
import { RailConsoleMessages } from "./RailConsoleMessages";
import { useRailPanelActions } from "./useRailPanelActions";
import { useRailTakeover } from "./useRailTakeover";
import { useRailMapLayers } from "./useRailMapLayers";
import { useRailPicking } from "./useRailPicking";
import { useRailPublish } from "./useRailPublish";
import { pinSwitches } from "./switchPins";
import { useRailBuild, useRailEngine } from "./useRailBuild";
import { useRailDrawing, useRailDrawingSaves } from "./useRailDrawing";
import { useRailTools, useToolInHand } from "./useRailTools";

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
  /**
   * Every railway of the project's OSM import (OSM XML, null without one), to take over; without an import and an
   * area, those of the map view `view`. Tests inject a fake.
   */
  fetchArea?: (view?: Bbox) => Promise<string | null>;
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

/**
 * Purpose: railway design tool (ADR-0030, ADR-0033), laid out like the railways tab of the line
 * and track drawing mockup. The planner places stations, draws tracks between their connection
 * points, and places catalogue switches; the engine fits curves, levels and ramps, draws
 * everything to scale and checks the design live.
 * Side effects: adds layers, markers and handlers to the map while mounted.
 */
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
  const {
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
  } = useRailDrawing({
    initial,
  });
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const { tool, setTool, resumed } = useToolInHand(optsKey);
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
  // A new turnout removed because its branch was not drawn says so, after the hint of the tool that comes next.
  useEffect(() => {
    if (turnoutsDropped) setAfterHint({ text: tNow("rail.say.turnoutRemoved") });
  }, [turnoutsDropped]);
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

  const { holding, released, hold, keepQuiet } = useRailDrawingSaves({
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
  });

  // Read through a ref so the callbacks built on it keep their identity while the drawing changes:
  // the edit handles are rebuilt when they change, which would end a drag after its first step.
  // Imports and analyses cover the project area only, so drawing past its edge is said as it happens.
  const outsideArea = useMemo(
    () => !!doc && !!area?.length && outsideDrawings({ railway: doc }, area).length > 0,
    [doc, area],
  );
  const projectRings = useMemo(() => (area ?? []).map((a) => a.ring), [area]);
  // A project without an area yet (one that follows its drawing, with nothing drawn) takes railways over from the
  // map view, as it was when the tool was picked.
  const takeoverBox = useMemo(
    () => (tool === "takeover" && !projectRings.length ? mapViewBox(map) : null),
    [tool, projectRings.length, map],
  );
  const areaRings = useMemo(
    () => (takeoverBox ? [boxRing(takeoverBox)] : projectRings),
    [takeoverBox, projectRings],
  );
  const fetchTakeover = useCallback(
    () => (takeoverBox ? fetchArea(takeoverBox) : fetchArea()),
    [fetchArea, takeoverBox],
  );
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

  // Each switch pinned where the full build put it, so that a later change to its track's curves leaves it there
  // (switchPins.ts); only when the build is of the drawing as it stands, and saved with the next change.
  const pinBuilt = useCallback(
    (built: Network, v: RailView) => {
      const now = latestRef.current?.doc;
      if (!now || latestRef.current?.draft || holding.current) return;
      if (built.switches !== now.switches || built.tracks !== now.tracks || built.stations !== now.stations)
        return;
      const pinned = pinSwitches(now, v);
      if (pinned === now) return;
      setDoc(pinned);
      // What `setDoc` keeps (it may give the ids anew) is what is not saved for this alone.
      if (latestRef.current?.doc) keepQuiet(latestRef.current.doc);
    },
    [latestRef, holding, keepQuiet, setDoc],
  );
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
    onFullBuild: pinBuilt,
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

  // The editor as it stands at this render, for the callbacks below and for `setDoc` and `setDraft`.
  latestRef.current = {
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
  const latest = latestRef as MutableRefObject<EditorState>;
  const {
    editTracks,
    branchOf,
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
  } = useRailTools({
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
  });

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
    pendingTurnout,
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
    pendingTurnout,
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
      fetchArea: fetchTakeover,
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
            fetchArea={fetchTakeover}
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
