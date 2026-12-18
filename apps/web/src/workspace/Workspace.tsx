import type { Map as MapLibreMap } from "maplibre-gl";
import type { SignalCorridorsDoc } from "../features/signal-plan/types";
import type { AccessResult } from "../features/accessibility/AccessibilityAnalysis";
import { railValues, setProjectRailRules } from "../features/railways/projectRules";
import { useByValue } from "../shell/useByValue";
import { useLiveDataNote } from "./useLiveDataNote";
import { useProjectPlugins } from "./useProjectPlugins";
import { useTableEstimates } from "./useTableEstimates";
import { BottomTabs, TopTabs, ViewSwitch } from "./WorkspaceTabs";
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { partStepFree, schematicNetwork } from "../features/schematic/lines";
import { lineCapacities, periodWindows, transitOf } from "../features/demand/bundle";
import {
  type DemandRidership,
  demandRidership,
  lineDepartures,
  withFrequency,
} from "../features/demand/ridership";
import { paramValue as benefitParam } from "../features/benefits/params";
import type { DemandDoc } from "../features/demand/zones";
import type { BenefitsDoc } from "../features/benefits/formulas";
import { benefitsApi } from "../features/benefits/data";
import type { Region, RegionsDoc } from "../features/benefits/regions";
import { terrainVersion } from "../features/geodata/api";
import { setDataProject, setTerrainImports } from "../geodata/projectData";
import { closeAnswers, keepAnswersFor } from "../projects/keptAnswers";
import { useCalculatedDoc } from "../projects/calculatedDoc";
import { SavedResultNotice } from "../projects/SavedResultNotice";
import { CalcProgressBar, NotCalculatedNotice, useCalcBusy, CalcJob } from "../projects/CalcProgress";
import { cancelCalculations } from "../projects/calcProgress";
import { calculateInBackground } from "../features/timetables/railPublish";
import { projectTimetable } from "../features/benefits/timetable";
import type { CargoBikeDoc } from "../features/cargo-bike/model";
import { AreaChecks } from "../features/area/AreaChecks";
import { economyApi } from "../features/costs/economy";
import { useProjectCurrency } from "../features/costs/currency";
import { journeySettingsFrom, parkValuesFrom } from "../features/journey-planner/projectSettings";
import type { FaresDoc } from "../features/fares/model";
import {
  type PluginLineInput,
  type ServiceDay,
  setProjectServiceDay,
  type StreetLineInput,
} from "../features/journey-planner/network";
import type { Timetable } from "../features/journey-planner/types";
import type { SchematicDoc } from "../features/schematic/Schematic";
import type { Network } from "../features/railways/types";
import type { LinePaths } from "../features/railways/linePaths";
import { PlannedModesProvider, plansRail, plansStreet } from "../projects/plannedModes";
import {
  newLineId,
  withLineColors,
  type SavedStreetLine,
  type StreetLinesDoc,
} from "../features/street-lines/saved";
import { preloadRailEngine } from "../features/railways/engine";
import { forgetSetups, loadSetups } from "../features/street-setup/model";
import type { JunctionSetup, StreetSetup } from "../features/street-setup/types";
import { formatDateTime, useI18n } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import type { MessageKey } from "../i18n/messages";
import {
  lineToolId,
  newToolLineKey,
  type PluginLinesDoc,
  type SavedPluginLine,
  toolLineKeys,
} from "../kits/saved";
import type { LineList as KitLineList } from "../kits/LinePicker";
import type { LonLat, Pier } from "../kits/types";
import type { DemandZone } from "../kits/ZoneEditor";
import { MapView } from "../map/MapView";
import { MapDataPanel } from "../features/geodata/MapDataPanel";
import { MapToolButton, MapToolGroup } from "../map/MapTools";
import { pluginTabs, type PluginTool } from "../plugins/registry";
import { can, type ClashItem, type Project, type ProjectsApi } from "../projects/api";
import {
  BackIcon,
  CargoBikeIcon,
  CheckCircleIcon,
  CloseIcon,
  ErrorIcon,
  GearIcon,
  HistoryIcon,
  LayersIcon,
  PenIcon,
  PlayIcon,
  RedoIcon,
  SchematicIcon,
  StoryIcon,
  SyncIcon,
  TableIcon,
  UndoIcon,
  MenuIcon,
  WarningIcon,
} from "../shell/icons";
import { ProjectName } from "./ProjectName";
import { VersionHistory } from "./VersionHistory";
import { clearVersionPreview, showVersionPreview } from "./versionPreview";
import type { DrawingVersion } from "../projects/versions";
import { ChecksProvider } from "../shell/checks";
import { checkSettingsFrom } from "./checkRules";
import { StopSpacingChecks } from "../features/walk/StopSpacingChecks";
import { TransferWalkChecks } from "../features/walk/TransferWalkChecks";
import { PlatformWidthChecks } from "../features/railways/PlatformWidthChecks";
import { StopBuildChecks } from "../features/street-lines/StopBuildChecks";
import { BrtChecks } from "../features/street-lines/BrtChecks";
import { EmptyLineChecks } from "../features/street-lines/EmptyLineChecks";
import { CustomRuleChecks } from "./CustomRuleChecks";
import { customRulesFrom } from "./customRules";
import { JobsProvider } from "../shell/jobs";
import { ConsoleNotice, MessageConsole } from "../shell/messageConsole";
import { asLayerStack, isOn, type LayerStack } from "../map/layerStack";
import { LayerStackContext } from "../map/layerStackContext";
import { PinnedLayers, PINNABLE, projectElements, type ProjectContent } from "./PinnedLayers";
import { ImportsWatcher } from "../features/geodata/ImportsWatcher";
import { RunsWatcher } from "../projects/RunsWatcher";
import { COMMENT_KIND } from "../shell/CommentNoticeList";
import type { CommentObjectType } from "../features/comments/api";
import { OtherModesLayer } from "./OtherModesLayer";
import { OtherProjectLayers } from "./OtherProjectLayers";
import { useOtherProjectRows } from "./OtherProjectsPanel";
import type { OtherProjectsDoc } from "../features/other-projects/snapshot";
import {
  type Chapter,
  chapterFrom,
  chaptersOf,
  type ChapterDraft,
  splitDraft,
  withDraft,
  showView,
  type StoryDoc,
  viewOf,
  withoutView,
} from "../features/story/story";
import { HelperLayers, helperLegends } from "./HelperLayers";
import { FleetLayer } from "./FleetLayer";
import { type CoreTab, HIDDEN_TABS, type Tab } from "../shell/route";
import { HelpMenu } from "../shell/HelpMenu";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import { TopBar } from "../shell/TopBar";
import { PROJECT_TOUR, Tour } from "../shell/Tour";
import { calendarFrom, serviceDayFor, simulationYearsFrom, weekendOf } from "./calendar";
import { WeekendContext } from "./dayTypeLabel";
import {
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  type PreferencesDoc,
  sameNameStationM,
  streetRulesFrom,
  choiceValue,
  countryDrivingSide,
  DRIVING_SIDE_PREF,
  withCountryDrivingSide,
  switchChoiceFrom,
  vehiclesOffFrom,
  helperColorsFrom,
} from "./preferences";
import { VehiclesOffContext } from "./projectVehicles";
import { EMPTY_FLEET, fleetFrom, type FleetDoc } from "../features/fleet/model";
import { pickLineDepot } from "../features/depots/fleetHomes";
import { loadDepotEngine } from "../features/depots/engine";
import { setOwnVehicles } from "../features/fleet/registry";
import type { DelayShares } from "../features/street-lines/types";
import { drawnBox } from "../features/area/drawnBox";
import { useAreaZoom } from "../features/area/useAreaZoom";
import { type Drawings, useDrawings } from "./useDrawings";
import { TablesTab } from "./TablesTab";
import { ScenariosContext, useScenarios } from "../features/scenarios/useScenarios";
import { CreateTools } from "./CreateTools";
import { GisPanel } from "./GisPanel";
import { SimulationFindingsProvider } from "../features/capacity/simulationFindings";
import { type SimView, SimulatorPanel } from "./SimulatorPanel";
import { hasFullSimulation } from "../features/sim-lab/api";
import { type GisView, GisTools } from "./GisTools";
import { PluginFrame } from "../plugins/code/PluginFrame";
import { STATIC_VIEWER } from "../static/mode";
import {
  LiveSelectionContext,
  type Peer,
  peerColor,
  type Selected,
  shapeBounds,
  useLive,
} from "../collab/live";
import { PeerOutlines } from "../collab/PeerOutlines";
import { PeopleBar, peopleOf } from "../collab/PeopleBar";
import { ShareWhere } from "../collab/ShareWhere";
import { ShareReport } from "../collab/ShareReport";
import { useAgentChat } from "../features/agent-chat/chat";
import { AgentChatSharing } from "../features/agent-chat/AgentChatPanel";
import { DRAWING_KINDS, type DrawingKind } from "../projects/drawings";
import { CommentsProvider } from "../features/comments/Comments";
import { MapComments } from "../features/comments/MapComments";
import { type CommentStop, ObjectComments, objectKey } from "../features/comments/Comments";
import type { ProjectComment } from "../features/comments/api";
import { focusCommentObject } from "../features/comments/focus";
import { commentableObjects, CommentsPanel } from "../features/comments/CommentsPanel";
import {
  type CommentNotice,
  openCommentsLater,
  takePendingComments,
  useCommentNotices,
} from "../features/comments/notices";
import { Dialog } from "../shell/Dialog";
import type { DepotsDoc, SavedDepot } from "../features/depots/types";
import { climatePlace } from "./climate";
import { ClimateKeeper } from "./ClimateKeeper";
import { networkPolylines } from "./climateZones";

// Editors and screens downloaded when first opened, so opening a project fetches only the tab shown.
const CargoBikeTab = lazyNamed(() => import("../features/cargo-bike/CargoBikeTab"), "CargoBikeTab");
const JourneyOnDay = lazyNamed(() => import("../features/journey-planner/JourneyOnDay"), "JourneyOnDay");
const Schematic = lazyNamed(() => import("../features/schematic/Schematic"), "Schematic");
const StreetLayoutLayer = lazyNamed(
  () => import("../features/street-layout/StreetLayoutLayer"),
  "StreetLayoutLayer",
);
const MapExports = lazyNamed(() => import("../features/schematic/MapExports"), "MapExports");
const TrackImport = lazyNamed(() => import("../features/railways/TrackImport"), "TrackImport");
const ProjectPreferences = lazyNamed(() => import("./ProjectPreferences"), "ProjectPreferences");
const StoryPanel = lazyNamed(() => import("../features/story/StoryPanel"), "StoryPanel");
const StoryPresenter = lazyNamed(() => import("../features/story/StoryPresenter"), "StoryPresenter");

type IconFn = (p: { size?: number }) => ReactNode;
const TAB_ICONS: Record<CoreTab, IconFn> = {
  simulator: PlayIcon,
  create: PenIcon,
  schematic: SchematicIcon,
  story: StoryIcon,
  gis: LayersIcon,
  tables: TableIcon,
  preferences: GearIcon,
};
/** Icons of the views plugin tabs show (the view id of the tab). */
const VIEW_ICONS: Record<string, IconFn> = { "cargo-bike": CargoBikeIcon };
const PLUGIN_TABS = pluginTabs();
const tabIcon = (x: Tab): IconFn =>
  TAB_ICONS[x as CoreTab] ?? VIEW_ICONS[PLUGIN_TABS.find((p) => p.id === x)?.view ?? ""] ?? LayersIcon;
/** Tabs drawn over the map; the others are full pages. The plugins' tabs all use the map. */
const MAP_TABS: readonly Tab[] = ["simulator", "create", "story", "gis", ...PLUGIN_TABS.map((x) => x.id)];
const NO_SETUPS: StreetSetup[] = [];
const NO_JUNCTIONS: JunctionSetup[] = [];
const NO_STREET_LINES: SavedStreetLine[] = [];

/** What the tabs that calculate read besides the railway, as they were at the last calculation. */
interface CalculatedOthers {
  streetLines: StreetLinesDoc | null;
  pluginLines: Record<string, SavedPluginLine>;
  preferences: PreferencesDoc | null;
}
const noOthers = (d: CalculatedOthers | null) => d === null;
/** Purpose: whether no street line and no plugin line is drawn, so nothing was worked out from them. */
const noLines = (d: CalculatedOthers) => !d.streetLines?.lines.length && !Object.keys(d.pluginLines).length;
/** The preferences without how the map looks, which no result depends on. */
function withoutVisuals(p: PreferencesDoc | null): PreferencesDoc | null {
  if (!p || p.visuals === undefined) return p;
  const rest = { ...p };
  delete rest.visuals;
  return rest;
}
const NO_REGIONS: Region[] = [];
const NO_PLUGIN_LINES: Record<string, SavedPluginLine> = {};
const NO_DEPOTS: SavedDepot[] = [];
/** Purpose: whether a railway has no track, so nothing was calculated from it. */
const noTrack = (r: Network | null) => !r || !r.tracks.length;
const NO_MODES: string[] = [];
/** The modifier key of shortcuts as the keyboard shows it. */
const MOD_KEY =
  typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform) ? "⌘" : "Ctrl+";
/** "street", "rail", "depots", or the id of a plugin tool (cable car, ferry…). */
type Build = string;
/** The economy API for the project's currency rate. */
const ECONOMY = economyApi();

/**
 * One open project (mockups "Project app"): the project name and the six tabs in the top bar (a bottom tab bar on
 * phones), the map, and a side panel (a bottom sheet on phones). Simulator holds the capacity run and the journey planner; Create holds
 * the street line tool and the railway editor; Schematic holds the network diagram and strip maps;
 * Tables holds the network and cost tables; the other tabs are placeholders
 * until their tools exist.
 */
/** The street line tool's list of lines, opened with "Suggest lines" (also in a project without lines). */
const SUGGEST_LINES = -1;

export function Workspace({
  api,
  projectId,
  tab,
  fresh,
  brand,
  account,
  onTab,
  onHome,
  onAbout,
  onOpenProject,
  onTourReady,
  existingRailways = false,
  userId = null,
  onRefreshSession,
  layerStack,
  onLayerStack,
}: {
  api: ProjectsApi;
  projectId: string;
  tab: Tab;
  fresh: boolean;
  brand: string;
  account: ReactNode;
  onTab: (t: Tab) => void;
  onHome: () => void;
  onAbout: () => void;
  /** Open another project (a notice of a new comment there was chosen in the bell). */
  onOpenProject?: (id: string) => void;
  /** Hands the account menu a way to start this project's tour (null once the project closes). */
  onTourReady?: (start: (() => void) | null) => void;
  /** Draw existing railways from OpenStreetMap in the railway tool (app setting). */
  existingRailways?: boolean;
  /** The signed-in person, so they can edit and delete their own comments. */
  userId?: string | null;
  /** Load the session again (a fresh CSRF token), before saving again after a refused save. */
  onRefreshSession?: () => void;
  /** This person's map layer list for the project (saved in their account; older accounts may hold a name list). */
  layerStack?: LayerStack | string[];
  onLayerStack?: (stack: LayerStack) => void;
}) {
  const { t, language } = useI18n();
  const [project, setProject] = useState<Project | null>(null);
  const [missing, setMissing] = useState(false);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [simChosen, setSim] = useState<SimView>("test");
  // The Journey view needs a full simulation: until one has finished, it cannot be chosen.
  const [fullSim, setFullSim] = useState(false);
  const sim: SimView = simChosen === "journey" && !fullSim ? "test" : simChosen;
  // The story map (#290): the chapter open on the Story tab, whether it is being presented full screen, and the
  // layer list changed while presenting or by someone who cannot edit (until another chapter opens).
  const [storyPick, setStoryPickState] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [storyLocal, setStoryLocal] = useState<LayerStack | null>(null);
  const setStoryPick = useCallback((id: string | null) => {
    setStoryPickState(id);
    setStoryLocal(null);
  }, []);
  // The group of tables shown in the Tables tab, and its scrolling area (back to the top on a change).
  const [tablesView, setTablesView] = useState("network");
  // The section chosen in each group of the Tables tab; a group opens on its first section.
  const [tablesParts, setTablesParts] = useState<Record<string, string>>({});
  const [gis, setGis] = useState<GisView>("streets");
  // The Walk to a stop analysis under Demand zones, folded away until opened.
  const [walkOpen, setWalkOpen] = useState(false);
  // On a phone the side panel is behind the menu button in the top bar; Escape closes it.
  const [panelShown, setPanelShown] = useState(false);
  useEffect(() => {
    if (!panelShown) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPanelShown(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelShown]);
  // What the Tables tab's sections work out and hand to each other (costs, benefits, fares, energy).
  const {
    costInfo,
    onCostEstimate,
    benefitEst,
    riders,
    onBenefitEstimate,
    fareInput,
    setFareInput,
    appraisalCosts,
    energyEst,
    setEnergyEst,
    appraisalFacts,
    tableFigures,
    farePrices,
  } = useTableEstimates();
  // The Create tool last used in this project, remembered in this browser so a reload reopens it.
  const [build, setBuildState] = useState<Build | null>(() => {
    try {
      return localStorage.getItem(`msl.create.tool.${projectId}`);
    } catch {
      return null;
    }
  });
  const setBuild = useCallback(
    (b: Build | null) => {
      setBuildState(b);
      try {
        if (b) localStorage.setItem(`msl.create.tool.${projectId}`, b);
      } catch {
        // Storage blocked: the tool is simply not remembered.
      }
    },
    [projectId],
  );
  // The street line being edited, as the tool last routed it, so the journey planner can ride it.
  const [line, setLine] = useState<StreetLineInput | null>(null);
  // Which street line the tool edits (the number of saved lines for a new one; null while none is picked), and
  // a count of switches so the tool opens afresh on the right line after a switch or a delete.
  const [streetIndex, setStreetIndex] = useState<number | null>(null);
  const [streetSwitch, setStreetSwitch] = useState(0);
  // The switch whose line still has to bring the map onto it (-1: none).
  const [framePick, setFramePick] = useState(-1);
  // On-demand zones from the service zone kit, for the journey planner.
  const [demandZones, setDemandZones] = useState<Record<string, DemandZone | null>>({});
  // The track topology last built in the railway tool, so street lines wait at its level crossings.
  const [railTopology, setRailTopology] = useState<unknown>(null);
  const [touring, setTouring] = useState(false);
  useEffect(() => {
    onTourReady?.(() => setTouring(true));
    return () => onTourReady?.(null);
  }, [onTourReady]);
  // The object whose comments show in a dialog: a notice in the bell was chosen.
  const [commentsOf, setCommentsOf] = useState<{ type: CommentNotice["objectType"]; id: string } | null>(
    null,
  );
  useEffect(() => setCommentsOf(takePendingComments(projectId)), [projectId]);
  useEffect(() => {
    setLine(null);
    setStreetIndex(null);
    setRailTopology(null);
  }, [projectId]);
  if (import.meta.env.DEV) Object.assign(window, { mobsimMap: map });

  useEffect(() => {
    setProject(null);
    setMissing(false);
    api.get(projectId).then(setProject, () => setMissing(true));
  }, [api, projectId]);

  // A project opens with the map on its area, or on its drawing when it has no area (Damascus bug 23).
  const areaView = useAreaZoom(
    map,
    projectId,
    typeof api.area === "function" ? (id: string) => api.area(id).get() : null,
    typeof api.drawings === "function" ? (id: string) => api.drawings(id).then(drawnBox) : null,
  );

  // The map tools read this project's imported OpenStreetMap and elevation data where it has some (ADR-0046).
  const geodata = useMemo(() => api.geodata(projectId), [api, projectId]);
  useEffect(() => {
    let open = true;
    setDataProject(projectId);
    // An answer that arrives after the project closed, or without import state, changes nothing.
    geodata.status().then(
      (s) => {
        if (!open) return;
        setDataProject(projectId, s?.osm?.current?.id ?? null);
        // Without import state (an older API) the heights are not kept.
        setTerrainImports(s ? terrainVersion(s) : null);
      },
      () => open && setTerrainImports(null),
    );
    return () => {
      open = false;
      setDataProject(null);
    };
  }, [geodata, projectId]);

  // The plugins this project uses, their tools and the tabs the project has (useProjectPlugins.ts).
  const { activePlugins, PLUGIN_TOOLS, activeTabs, projectTabs } = useProjectPlugins(
    api,
    projectId,
    language,
    tab,
    onTab,
  );

  useEffect(() => {
    if (project) document.title = `${project.name} · ${brand}`;
    return () => {
      document.title = brand;
    };
  }, [project, brand]);

  const onMap = MAP_TABS.includes(tab);
  const editable = project ? can.edit(project) : false;
  // Version history: the panel, and an earlier railway version shown on the map.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewed, setPreviewed] = useState<DrawingVersion | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  useEffect(() => {
    if (!map || !previewed || typeof api.versionPreview !== "function") return;
    let gone = false;
    setPreviewError(null);
    api.versionPreview(projectId, previewed.version).then(
      (data) => {
        if (!gone) showVersionPreview(map, data);
      },
      (e: unknown) => {
        if (!gone) setPreviewError(engineErrorText(e));
      },
    );
    return () => {
      gone = true;
      clearVersionPreview(map);
    };
  }, [map, previewed, api, projectId]);
  useEffect(() => setPreviewed(null), [projectId]);
  // A Commenter cannot change the network but can comment: the badge and the Create tab say so.
  const commenter = !editable && project?.myRole === "commenter" && !project.viaPublic;
  const projectKey = project?.id ?? null;
  // Comments on the project's objects: everyone who can read the project reads them; Commenters and up write.
  const commentsApi = useMemo(
    () => (projectKey && typeof api.comments === "function" ? api.comments(projectKey) : null),
    [api, projectKey],
  );
  // New comments and replies on all the person's projects, for the bell.
  const noticesApi = useMemo(
    () => (typeof api.commentNotices === "function" ? api.commentNotices() : null),
    [api],
  );
  const results = useMemo(
    () => (projectKey && typeof api.results === "function" ? api.results(projectKey) : null),
    [api, projectKey],
  );
  // The long calculations' answers (railway built, timetables planned, schematic laid out) are read back from the
  // project instead of worked out on every visit (bug 14). Set while rendering, before the tabs' effects ask.
  const answersApi = useMemo(
    () => (typeof api.results === "function" ? api.results(projectId) : null),
    [api, projectId],
  );
  keepAnswersFor(answersApi ? projectId : null, answersApi, editable);
  useEffect(() => {
    keepAnswersFor(answersApi ? projectId : null, answersApi, editable);
    // The engine and the saved answers load ahead of the map data the tabs ask for.
    preloadRailEngine();
    return () => closeAnswers(projectId);
    // The right to save follows `editable` from the call above while rendering.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the right to save follows `editable` from the call above while rendering
  }, [answersApi, projectId]);
  const simulations = useMemo(
    () => (projectKey && typeof api.simulations === "function" ? api.simulations(projectKey) : null),
    [api, projectKey],
  );
  useEffect(() => {
    setFullSim(false);
    if (!simulations) return;
    let live = true;
    void simulations.list().then(
      (l) => live && setFullSim(hasFullSimulation(l)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [simulations]);
  const demandRuns = useMemo(
    () => (projectKey && typeof api.demandRuns === "function" ? api.demandRuns(projectKey) : null),
    [api, projectKey],
  );
  const lineDesigns = useMemo(
    () => (projectKey && typeof api.lineDesigns === "function" ? api.lineDesigns(projectKey) : null),
    [api, projectKey],
  );
  // The project's population layers (GIS tab). `populationVersion` changes when the layer the project uses
  // changes, so the noise map, the walk analysis and the benefit tables fetch their people again.
  const population = useMemo(
    () => (projectKey && typeof api.population === "function" ? api.population(projectKey) : null),
    [api, projectKey],
  );
  const [populationVersion, setPopulationVersion] = useState(0);
  const fetchPeople = useMemo(
    () => (population ? (bbox: [number, number, number, number]) => population.grid(bbox) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new function when the population data changes
    [population, populationVersion],
  );
  const benefitsApiOfProject = useMemo(
    () => (population ? benefitsApi(undefined, population.catchments) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new API when the population data changes
    [population, populationVersion],
  );

  // What is drawn in the project, saved with it a moment after each change.
  const allDrawings = useDrawings(api, projectId, editable);
  // The drawings as the scenario chosen under Map layers shows them: the map, the tools and the tables see only
  // its objects, and their changes are merged back into the whole drawings (features/scenarios).
  const { drawings, scenarios } = useScenarios(allDrawings, projectId, editable, t("scn2.default"));
  // Who else has the project open and where, and the drawings they save, over one WebSocket (10 §1.2).
  // Who saved each kind last, for the colour of the check mark's pulse.
  const savedBy = useRef(new Map<string, string | null>());
  const live = useLive(projectId, !STATIC_VIEWER && !!project, (x) => {
    if (!DRAWING_KINDS.has(x.kind as DrawingKind)) return;
    savedBy.current.set(x.kind, x.by?.id ?? null);
    // A save an agent made names the agent and the person it works for.
    const who = x.agent
      ? t("live.agentFor", { client: x.agent.client, name: x.by?.displayName || t("save.someone") })
      : (x.by?.displayName ?? null);
    drawings.remoteSaved(x.kind as DrawingKind, x.version, who);
  });
  // New comments and replies on all the person's projects; read again when this project's comments change.
  const notices = useCommentNotices(noticesApi, live.commentsPing);
  // The object selected in the tool in use, which the others see outlined on the map.
  const [selected, setSelected] = useState<Selected | null>(null);
  const people = useMemo(() => peopleOf(live.peers, userId), [live.peers, userId]);
  // Someone else's drawing loaded here: the save check mark pulses for a few seconds in that person's colour, so a
  // tool opening again is no surprise. Its tooltip and the screen reader say who saved what.
  const [changedNote, setChangedNote] = useState<{ text: string; colour: string } | null>(null);
  useEffect(() => {
    const c = drawings.changed;
    if (!c) return;
    const by = savedBy.current.get(c.kind);
    setChangedNote({
      colour: by ? peerColor(by) : "#0284c7",
      text: t("live.changed", {
        who: c.by ?? t("save.someone"),
        // Not every kind has a name of its own.
        drawing:
          t(`drawing.${c.kind}` as MessageKey) === `drawing.${c.kind}`
            ? t("live.otherData")
            : t(`drawing.${c.kind}` as MessageKey),
      }),
    });
    const timer = window.setTimeout(() => setChangedNote(null), 5000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per change loaded
  }, [drawings.changed]);
  // Map data the tools read live, outside the project's imports, said once (useLiveDataNote.ts).
  const { liveData, liveNote, hideLiveNote } = useLiveDataNote(projectId);
  // A new session (Try again after a refused save loads it) sends what was refused once more.
  const firstApi = useRef(api);
  useEffect(() => {
    if (api !== firstApi.current && drawings.status === "failed") drawings.retry();
    firstApi.current = api;
    // Only a new API client (a new CSRF token) is a reason to try again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new API client (a new CSRF token) is a reason to try again
  }, [api]);
  const streetLines = drawings.doc<StreetLinesDoc>("street-lines");
  const railway = drawings.doc<Network>("railway");
  // Something the results are worked out from was changed since the project opened (set further down): they may
  // be out of date now, which the bar at the bottom says on every tab (the project's saved answers are read for
  // that, as when a tab that calculates shows).
  const [inputsChanged, setInputsChanged] = useState<string | null>(null);
  // Tables, Costs, Timetables and Schematic calculate from the railway as last calculated: after a change they
  // show the last results, marked out of date, until the planner recalculates.
  const wantsResults =
    tab === "schematic" || tab === "tables" || tab === "preferences" || inputsChanged === projectId;
  const calculated = useCalculatedDoc(projectId, "railway", railway, drawings.loaded, noTrack, wantsResults);
  // Cable car and ferry lines of the plugin tools, per tool: the drawing, the line the journey
  // planner rides and the shape the noise map needs.
  // Lines drawn with the tools of a plugin that is now off stay in the project but are not shown or counted
  // until the plugin is on again. A tool's further lines are kept under `<tool id>-2`, `<tool id>-3`…
  const pluginDoc = drawings.doc<PluginLinesDoc>("plugin-lines")?.tools ?? NO_PLUGIN_LINES;
  const toolOn = useMemo(() => {
    const on = PLUGIN_TOOLS.map((x) => x.id);
    return (key: string) => lineToolId(key, on) !== null;
  }, [PLUGIN_TOOLS]);
  const pluginSaved = useMemo(() => {
    const kept = Object.entries(pluginDoc).filter(([key]) => toolOn(key));
    return kept.length === Object.keys(pluginDoc).length ? pluginDoc : Object.fromEntries(kept);
  }, [pluginDoc, toolOn]);
  const pluginLines: Record<string, PluginLineInput | null> = Object.fromEntries(
    Object.entries(pluginSaved).map(([id, x]) => [id, x.line]),
  );
  const savePluginLine = (id: string, saved: SavedPluginLine) =>
    drawings.set("plugin-lines", {
      tools: { ...(drawings.doc<PluginLinesDoc>("plugin-lines")?.tools ?? {}), [id]: saved },
    } satisfies PluginLinesDoc);
  const deletePluginLine = (id: string) => {
    const tools = { ...(drawings.doc<PluginLinesDoc>("plugin-lines")?.tools ?? {}) };
    delete tools[id];
    drawings.set("plugin-lines", { tools } satisfies PluginLinesDoc);
  };
  // The line of each water route tool open in the editor (ferry: several lines per project), by tool id.
  const [pluginLinePick, setPluginLinePick] = useState<Record<string, string>>({});
  // The trains of the rail service lines as last published in the railway tool, for the journey planner.
  const railLines = drawings.doc<Timetable>("rail-timetable");
  // Street setups from the GIS tab: they override OSM in the street line tool and the railway editor.
  const setups = drawings.doc<StreetSetup[]>("street-setups") ?? NO_SETUPS;
  // The demand run the planner picked for ridership (Demand section): its boardings replace the formula
  // estimate in the Tables tab and the system test.
  const ridershipRun = drawings.doc<DemandDoc>("demand")?.ridershipRun ?? null;
  const [demandRidershipState, setDemandRidership] = useState<DemandRidership | null>(null);
  useEffect(() => {
    if (!ridershipRun || !demandRuns) {
      setDemandRidership(null);
      return;
    }
    let alive = true;
    demandRuns.get(ridershipRun).then(
      (r) => {
        if (!alive) return;
        setDemandRidership(
          r.status === "done" && r.result ? demandRidership(r.id, r.finishedAt, r.result) : null,
        );
      },
      () => {
        if (alive) setDemandRidership(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [ridershipRun, demandRuns]);
  const runRidership = demandRidershipState?.runId === ridershipRun ? demandRidershipState : null;
  // Drawn stops and platforms with their recorded step-free access, for the demand model.
  const stopAccess = useMemo(
    () =>
      schematicNetwork(railway, streetLines).stations.flatMap((st) =>
        st.parts.map((p) => ({ lonlat: p.lonlat, stepFree: partStepFree(p) })),
      ),
    [railway, streetLines],
  );
  const changeSetups = (next: StreetSetup[]) => drawings.set("street-setups", next);
  // Junction setups from the GIS tab: traffic lights given to or taken from junctions, for the road run.
  const junctionSetups = drawings.doc<JunctionSetup[]>("junction-setups") ?? NO_JUNCTIONS;
  const changeJunctions = (next: JunctionSetup[]) => drawings.set("junction-setups", next);
  // GIS tab regions: their values take priority in the benefit tables.
  const regions = drawings.doc<RegionsDoc>("regions")?.regions ?? NO_REGIONS;
  // Benefit tables settings: the project's formulas and its own boardings per station or stop.
  const benefitsDoc = drawings.doc<BenefitsDoc>("benefits");
  // Project preferences: assumption values the project changes, such as the delays in traffic.
  const preferences = drawings.doc<PreferencesDoc>("preferences");
  // How the project shows each design rule's findings in Checks (Project preferences → Design rules).
  const checkSettings = useMemo(() => checkSettingsFrom(preferences), [preferences]);
  // Places per vehicle of each drawn line, so the demand model weighs crowding in its assignment (#288).
  const demandCapacities = useMemo(
    () => lineCapacities(railway, streetLines?.lines ?? [], preferences?.values),
    [railway, streetLines, preferences?.values],
  );

  // The drawn stations as the network map has them, for the journey planner's step-free stops, bike and car
  // parking and tariff zones.
  const pluginLinesKey = JSON.stringify(Object.values(pluginLines).filter((l) => l !== null));
  const stationNet = useMemo(
    () =>
      schematicNetwork(
        railway,
        streetLines,
        JSON.parse(pluginLinesKey) as PluginLineInput[],
        preferences?.values,
      ),
    [railway, streetLines, pluginLinesKey, preferences?.values],
  );
  // What the same tabs read besides the railway: the street lines, the cable car and ferry lines and the
  // preferences (not how the map looks). They too stay as last calculated after a change made elsewhere, until
  // the planner recalculates; a project that kept none yet takes them as they are.
  const liveOthers = useMemo<CalculatedOthers>(
    () => ({ streetLines, pluginLines: pluginSaved, preferences: withoutVisuals(preferences) }),
    [streetLines, pluginSaved, preferences],
  );
  const others = useCalculatedDoc(projectId, "others", liveOthers, drawings.loaded, noOthers, wantsResults);
  useEffect(() => {
    if (others.ready && others.pending) others.adopt(liveOthers);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- adopted once, when the kept answers are ready and none are kept yet
  }, [others.ready, others.pending]);
  // While nothing is drawn, nothing was worked out: a preference changed then makes no result out of date, so a
  // new, empty project does not open with "out of date". Results that were already out of date stay so.
  const nothingDrawn =
    noTrack(railway) &&
    noLines(liveOthers) &&
    (others.doc === null || noLines(others.doc)) &&
    !calculated.stale;
  const othersFresh = useRef(false);
  useEffect(() => {
    if (others.ready && others.stale && nothingDrawn && othersFresh.current) others.adopt(liveOthers);
    else othersFresh.current = others.ready && !others.stale && !others.pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `adopt` is stable per project
  }, [others.ready, others.stale, others.pending, nothingDrawn, liveOthers]);
  const keptOthers = others.stale ? others.doc : null;
  const calcStreetLines = keptOthers ? keptOthers.streetLines : streetLines;
  const calcPluginSaved = keptOthers ? keptOthers.pluginLines : pluginSaved;
  const calcPreferences = useMemo(
    () =>
      keptOthers
        ? keptOthers.preferences
          ? ({ ...keptOthers.preferences, visuals: preferences?.visuals } as PreferencesDoc)
          : null
        : preferences,
    [keptOthers, preferences],
  );
  const calcPluginLineList = useMemo(
    () =>
      Object.values(calcPluginSaved)
        .map((x) => x.line)
        .filter((l): l is PluginLineInput => l !== null),
    [calcPluginSaved],
  );
  // A preference changed in a tab that shows the results applies at once, there and in the project. While the
  // preferences changed elsewhere wait for Recalculate, the tabs do not change them.
  const prefsAsCalculated =
    !keptOthers || JSON.stringify(keptOthers.preferences) === JSON.stringify(liveOthers.preferences);
  const setPreferencesInTab =
    editable && prefsAsCalculated
      ? (d: PreferencesDoc) => {
          drawings.set("preferences", d);
          others.adopt({ ...(keptOthers ?? liveOthers), preferences: withoutVisuals(d) });
        }
      : undefined;
  const resultsStale = calculated.stale || others.stale;
  // The render before the effect above adopts the change made while nothing is drawn: no warning in the console.
  const othersAdopting = others.ready && others.stale && nothingDrawn && othersFresh.current;
  const inputsAtOpen = useRef<{ project: string; railway: Network | null; others: CalculatedOthers } | null>(
    null,
  );
  useEffect(() => {
    if (!drawings.loaded) return;
    const at = inputsAtOpen.current;
    if (at?.project !== projectId) inputsAtOpen.current = { project: projectId, railway, others: liveOthers };
    else if (at.railway !== railway || at.others !== liveOthers) setInputsChanged(projectId);
  }, [drawings.loaded, projectId, railway, liveOthers]);
  // While they calculate, one progress bar counts their steps; a railway nothing was worked out from yet waits
  // for the planner's Calculate.
  const calcBusy = useCalcBusy();
  // Calculate and Recalculate start the railway's build and timetables in the background at once, so they go
  // on when the planner leaves the tab; the tabs read the answers kept with the project.
  const startCalculation = () => {
    calculated.recalculate();
    others.recalculate();
    const prefs = drawings.doc<PreferencesDoc>("preferences");
    if (railway) calculateInBackground(railway, calendarFrom(prefs), prefs?.values);
  };
  const cancelCalculation = () => {
    cancelCalculations();
    calculated.cancel();
    others.cancel();
  };
  const railwayNotice =
    calculated.pending || resultsStale || calcBusy ? (
      <div className="flex flex-col gap-2">
        {calcBusy ? (
          <CalcProgressBar projectId={projectId} onCancel={cancelCalculation} />
        ) : calculated.pending ? (
          <NotCalculatedNotice onCalculate={startCalculation} />
        ) : (
          <SavedResultNotice state="stale" onRecalculate={startCalculation} />
        )}
      </div>
    ) : null;
  // A calculation that ended leaves nothing for Cancel to go back to.
  useEffect(() => {
    if (calcBusy) return;
    calculated.settle();
    others.settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the calculation ends
  }, [calcBusy]);
  // Kept by value, so editing another value (a unit cost) does not re-run what reads them.
  const journeySettings = useByValue((p) => journeySettingsFrom(p?.values), preferences);
  const parkValues = useByValue((p) => parkValuesFrom(p?.values), preferences);
  // The street rules every street line follows (Project preferences).
  const streetRules = useByValue(streetRulesFrom, preferences);
  // Road depots shared by the street lines (depot tool).
  const depotsDoc = drawings.doc<DepotsDoc>("depots");
  // The names of the objects that can carry comments, for the bell's notices and the comments dialog.
  const commentLabels = useMemo(
    () =>
      new Map(
        commentableObjects(t, railway, streetLines, depotsDoc).map((o) => [objectKey(o.type, o.id), o.label]),
      ),
    [t, railway, streetLines, depotsDoc],
  );
  const noticeLabel = useCallback(
    (n: CommentNotice) =>
      n.projectId === projectId ? (commentLabels.get(objectKey(n.objectType, n.objectId)) ?? null) : null,
    [commentLabels, projectId],
  );
  // A chosen notice opens its object's comments, here or in its own project, and is then read.
  const openNotice = useCallback(
    (n: CommentNotice) => {
      if (n.projectId === projectId) setCommentsOf({ type: n.objectType, id: n.objectId });
      else {
        openCommentsLater(n.projectId, n.objectType, n.objectId);
        onOpenProject?.(n.projectId);
      }
    },
    [projectId, onOpenProject],
  );
  // The person's chat with their AI agents in this project, for the console's Agents tab.
  const chatApi = useMemo(
    () => (!STATIC_VIEWER && typeof api.agentChat === "function" ? api.agentChat(projectId) : null),
    [api, projectId],
  );
  const chatLive = useMemo(
    () => ({ ping: live.chatPing, connected: live.connected }),
    [live.chatPing, live.connected],
  );
  const agentChat = useAgentChat(chatApi, projectId, chatLive);
  // The new comments for the console's Comments tab (App settings), where comments can be followed.
  // The stops a rail or street service line's comments can name with "#": the line's stations, or its stops.
  const lineStops = useCallback(
    (type: CommentNotice["objectType"], id: string): CommentStop[] | null => {
      if (type === "service-line") {
        const line = railway?.lines?.find((l) => l.id === id);
        if (!line) return null;
        return [...new Set(line.stations)].flatMap((sid) => {
          const st = railway?.stations.find((x) => x.id === sid);
          return st ? [{ name: st.name?.trim() || t("rail.stationN", { id: sid }), station: sid }] : [];
        });
      }
      if (type === "street-line") {
        const line = streetLines?.lines.find((l) => l.id === id);
        if (!line) return null;
        let n = 0;
        return line.points.flatMap((p) =>
          p.kind === "via" ? [] : [{ name: p.name?.trim() || t("comments.stopN", { n: ++n }), at: p.lonlat }],
        );
      }
      return null;
    },
    [railway, streetLines, t],
  );
  const openStopRef = useRef<((st: CommentStop) => void) | null>(null);
  // Choosing a thread there shows its object (openComment, set further down once the tools' state is known).
  const openCommentRef = useRef<((c: ProjectComment) => void) | null>(null);
  const consoleComments = noticesApi
    ? {
        notices,
        onOpenNotice: openNotice,
        objectLabel: noticeLabel,
        projectId,
        labelOf: (type: CommentNotice["objectType"], id: string) =>
          commentLabels.get(objectKey(type, id)) ?? null,
        onOpenObject: (c: ProjectComment) => openCommentRef.current?.(c),
      }
    : undefined;
  // While an object's comments are open, its new comments count as read.
  const { comments: noticeList, markRead } = notices;
  useEffect(() => {
    if (!commentsOf) return;
    const ids = noticeList
      .filter(
        (n) => n.projectId === projectId && n.objectType === commentsOf.type && n.objectId === commentsOf.id,
      )
      .map((n) => n.id);
    if (ids.length) markRead({ ids });
  }, [commentsOf, noticeList, markRead, projectId]);
  // The currency all money is shown in, and its exchange rate (Project preferences).
  const currencyState = useProjectCurrency(preferences, ECONOMY);
  // The country at the project's location, for the calendar's public holidays (Project preferences).
  const place = railway?.origin ?? streetLines?.lines[0]?.points[0]?.lonlat ?? null;
  // The project's country: the main one of its area, looked up once (#140 step 3); else at the drawing.
  const drawnCountry = usePlaceCountry(areaView?.countries?.main ? null : place);
  const placeCountry = areaView?.countries?.main?.iso2 ?? drawnCountry;
  // A new project keeps to the driving side of its country (Project preferences → Parameters), set once the
  // country is known and before any street line or street setup is drawn, so existing street work keeps its side.
  const sideToSet =
    editable &&
    drawings.loaded &&
    !streetLines?.lines.length &&
    !setups.length &&
    choiceValue(preferences, DRIVING_SIDE_PREF) === undefined
      ? countryDrivingSide(placeCountry)
      : null;
  useEffect(() => {
    if (sideToSet) drawings.set("preferences", withCountryDrivingSide(preferences, placeCountry)!);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set once per project, when the country's side becomes known
  }, [sideToSet, projectId]);
  // Where the project's climate is asked for (Project preferences → Climate; kept by ClimateKeeper).
  const climateAt = climatePlace(areaView?.bbox, place);
  const climateLines = useMemo(() => networkPolylines(railway, streetLines?.lines), [railway, streetLines]);
  const currency = currencyState.currency;
  const delays: DelayShares = useByValue(delaysFrom, preferences);
  const designValues: Record<string, number> = useByValue(designValuesFrom, preferences);
  const customRules = useByValue(customRulesFrom, preferences);
  // The project's weekday service day (Calendar and years): the tools' peak windows, and the first and last
  // departure of lines without their own. Set before the tools render; back to the default when the project closes.
  const weekday: ServiceDay = useByValue((p) => serviceDayFor(calendarFrom(p), "weekday"), preferences);
  // The project's weekend names the Saturday and Sunday day types in every tool (Friday and Saturday in Syria).
  const weekend = useByValue((p) => weekendOf(calendarFrom(p)), preferences);
  useMemo(() => setProjectServiceDay(weekday), [weekday]);
  useEffect(() => () => setProjectServiceDay(null), []);
  const designTexts: Record<string, string> = useByValue(designTextsFrom, preferences);
  const switchChoice = useByValue(switchChoiceFrom, preferences);
  // Every rail engine of the page builds with the project's rules, not only the editor's: set before the tools
  // render, and back to the library's when the project closes.
  useMemo(
    () => setProjectRailRules({ values: railValues(designValues, designTexts, delays), switchChoice }),
    [designValues, designTexts, delays, switchChoice],
  );
  useEffect(() => () => setProjectRailRules(null), []);
  // The project's own vehicles and its fleet (Project preferences). Own vehicles join the catalogue's for
  // every tool: set them before the tools render, and leave the catalogue alone when the project closes.
  const fleetRaw = drawings.doc<FleetDoc>("fleet");
  const fleet = useMemo(() => (fleetRaw ? fleetFrom(fleetRaw) : EMPTY_FLEET), [fleetRaw]);
  // The depot step for a street line with "Auto": every other line and the Fleet as saved.
  const pickDepot = useCallback(
    async (line: SavedStreetLine, index: number) =>
      pickLineDepot(
        { ...line, routedWith: "" } as SavedStreetLine,
        index,
        streetLines?.lines ?? [],
        depotsDoc?.depots ?? NO_DEPOTS,
        fleetRaw ? fleet : null,
        preferences?.values,
        (await loadDepotEngine()).assignFleet,
      ),
    [streetLines, depotsDoc, fleetRaw, fleet, preferences],
  );
  setOwnVehicles(fleet.vehicles);
  useEffect(() => () => setOwnVehicles([]), []);
  const offList = useByValue((p) => [...vehiclesOffFrom(p)], preferences);
  const vehiclesOff = useMemo(
    // A new set when the own vehicles change too, so the line tools' vehicle lists render again.
    () => {
      void fleet.vehicles;
      return new Set(offList) as ReadonlySet<string>;
    },
    [offList, fleet.vehicles],
  );
  // Street setups made before projects saved drawings were kept in this browser: move them to the project once.
  useEffect(() => {
    if (!drawings.loaded || !editable) return;
    const local = loadSetups(projectId);
    if (local.length && !drawings.doc("street-setups")) drawings.set("street-setups", local);
    forgetSetups(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- moved once, when the drawings have loaded
  }, [drawings.loaded, editable, projectId]);
  const savedStreet = streetLines?.lines ?? NO_STREET_LINES;
  // The project's things drawn on every map tab, as the person's map layer list (Map layers) switches them.
  const pinContent = useMemo<ProjectContent>(
    () => ({
      railway,
      railPaths: (railLines as { line_paths?: LinePaths } | null)?.line_paths ?? null,
      streetLines: savedStreet,
      pluginLines: pluginSaved,
      setups,
      junctions: junctionSetups,
      regions,
      depots: depotsDoc?.depots ?? NO_DEPOTS,
      comments: !!commentsApi,
    }),
    [railway, railLines, savedStreet, pluginSaved, setups, junctionSetups, regions, depotsDoc, commentsApi],
  );
  const ownStack = useMemo(() => asLayerStack(layerStack), [layerStack]);
  // The story map (#290): on the Story tab the chapter open shows its own layer list. Owners and Editors change
  // that chapter's layers in Map layers; others (and anyone while presenting) change them until another chapter.
  const storyDoc = drawings.doc<StoryDoc>("story");
  // A chapter just added is saved only once its title or text is written.
  const [storyDraft, setStoryDraft] = useState<ChapterDraft | null>(null);
  const madeChapter = useRef<Chapter | null>(null);
  useEffect(() => setStoryDraft(null), [projectId]);
  const savedChapters = useMemo(() => chaptersOf(storyDoc), [storyDoc]);
  const chapters = useMemo(() => withDraft(savedChapters, storyDraft), [savedChapters, storyDraft]);
  const storyChapter = tab === "story" ? (chapters.find((c) => c.id === storyPick) ?? null) : null;
  const chapterStack = useMemo(
    () => (storyChapter ? asLayerStack(storyChapter.layers) : null),
    [storyChapter],
  );
  const stack = (storyChapter && storyLocal) ?? chapterStack ?? ownStack;
  const saveChapters =
    editable && drawings.loaded
      ? (next: Chapter[]) => {
          // The chapter "Add chapter" just made is unwritten too.
          const made = madeChapter.current;
          madeChapter.current = null;
          const at = made ? next.findIndex((c) => c.id === made.id) : -1;
          const before = storyDraft ?? (made && at >= 0 ? { chapter: made, at } : null);
          const { save, draft } = splitDraft(next, before);
          setStoryDraft(draft);
          if (JSON.stringify(save) !== JSON.stringify(savedChapters))
            drawings.set("story", { chapters: save } satisfies StoryDoc);
        }
      : undefined;
  const stackSink = useRef<((next: LayerStack) => void) | undefined>(undefined);
  stackSink.current = storyChapter
    ? saveChapters && !presenting
      ? (next) => saveChapters(chapters.map((c) => (c.id === storyChapter.id ? { ...c, layers: next } : c)))
      : setStoryLocal
    : onLayerStack;
  const canStack = Boolean(stackSink.current);
  // The same function on every render, so the map does not lay out its layers again for nothing.
  const onStack = useCallback((next: LayerStack) => stackSink.current?.(next), []);
  const elements = useMemo(() => projectElements(pinContent), [pinContent]);
  const pinned = useMemo(
    () => new Set(PINNABLE.filter((e) => elements.includes(e) && isOn(stack, `element:${e}`))),
    [elements, stack],
  );
  const helperColors = useMemo(() => helperColorsFrom(preferences), [preferences]);
  const legends = useMemo(() => helperLegends(t, helperColors), [t, helperColors]);
  const checkBuildings = useMemo(
    () =>
      typeof api.buildingClashes === "function"
        ? (body: { items: ClashItem[] }, signal?: AbortSignal) => api.buildingClashes(projectId, body, signal)
        : null,
    [api, projectId],
  );
  // Other projects shown as read-only layers (#319), saved with the project for all its members.
  const otherProjects = drawings.doc<OtherProjectsDoc>("other-projects");
  const otherRows = useOtherProjectRows({
    api,
    projectId,
    doc: otherProjects,
    onDoc: editable && drawings.loaded ? (d) => drawings.set("other-projects", d) : undefined,
  });
  const stackState = useMemo(
    () => (project && canStack ? { stack, onStack, elements, projects: otherRows } : null),
    [project, canStack, onStack, stack, elements, otherRows],
  );
  // The map flies to the chapter opened, and again when its view is changed.
  const chapterView = storyChapter?.view ? JSON.stringify(storyChapter.view) : null;
  useEffect(() => {
    // A chapter without a map view of its own leaves the map where it is.
    if (map && storyChapter?.view) showView(map, storyChapter.view);
    // The chapter's id and view say when to move; its title and text do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the chapter's id and view say when to move
  }, [map, storyChapter?.id, chapterView]);
  // The presenter view: the map fills the screen (the browser's full screen where it can) with the chapter over it.
  const storyShown = presenting && storyChapter !== null;
  const startStory = () => {
    if (!storyChapter && chapters[0]) setStoryPick(chapters[0].id);
    setPresenting(true);
  };
  useEffect(() => {
    if (tab !== "story" || !chapters.length) setPresenting(false);
  }, [tab, chapters.length]);
  useEffect(() => {
    if (!storyShown) return;
    let full = false;
    // Leaving the browser's full screen (Escape, or its own button) ends the presentation too.
    const onChange = () => {
      if (document.fullscreenElement) full = true;
      else if (full) setPresenting(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    if (document.fullscreenEnabled && !document.fullscreenElement)
      document.documentElement.requestFullscreen?.().catch(() => {});
    const resize = requestAnimationFrame(() => map?.resize());
    return () => {
      cancelAnimationFrame(resize);
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      requestAnimationFrame(() => map?.resize());
    };
  }, [storyShown, map]);
  // Street lines saved before lines had ids get one, so their comments stay with them, and before lines had
  // colours a colour of their own, so lines of one mode can be told apart (Owners and Editors save).
  useEffect(() => {
    if (!drawings.loaded || !editable || !streetLines?.lines.some((l) => !l.id || !l.color)) return;
    drawings.set("street-lines", {
      ...streetLines,
      lines: withLineColors(streetLines.lines.map((l) => (l.id ? l : { ...l, id: newLineId() }))),
    } satisfies StreetLinesDoc);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `drawings.set` is read when the lines need ids or colours
  }, [drawings.loaded, editable, streetLines]);
  // No line is open until one is picked or Create line is pressed, so its settings only show for it.
  const editedStreet: number | null =
    streetIndex === SUGGEST_LINES || streetIndex === null ? null : Math.min(streetIndex, savedStreet.length);
  const switchStreet = (i: number | null) => {
    setStreetIndex(i);
    setStreetSwitch((n) => n + 1);
    // A line the planner opens brings the map onto it once; opened again on a tab or tool switch, it keeps
    // the map where it is.
    setFramePick(i === null ? -1 : streetSwitch + 1);
    setLine(null);
  };
  const saveStreet = (l: SavedStreetLine) => {
    if (editedStreet === null) return;
    const next = [...savedStreet];
    next[editedStreet] = { ...l, id: savedStreet[editedStreet]?.id ?? l.id ?? newLineId() };
    drawings.set("street-lines", { lines: next } satisfies StreetLinesDoc);
  };
  // The fix under a stop length or kerb check: sets the stop's value in the saved lines. A line open in the editor
  // keeps its own copy of the stops, so it is set there (the stop's panel) and not from here.
  const setStopBuild = (line: number, point: number, field: "length_m" | "kerb_height_mm", value: number) => {
    if (line === editedStreet || !savedStreet[line]?.points[point]) return false;
    drawings.set("street-lines", {
      lines: savedStreet.map((l, i) =>
        i === line
          ? { ...l, points: l.points.map((p, k) => (k === point ? { ...p, [field]: value } : p)) }
          : l,
      ),
    } satisfies StreetLinesDoc);
    return true;
  };
  // The street line whose checks were last listed, so a check of it chosen in the bell opens that line again.
  const lastStreetLine = useRef<string | null>(null);
  if (editedStreet !== null && savedStreet[editedStreet]?.id)
    lastStreetLine.current = savedStreet[editedStreet]!.id!;
  // Where the map flies once a map tab is open, for a comment with a place of its own (a map pin, a street).
  const flyLater = useRef<[number, number] | null>(null);
  useEffect(() => {
    const at = flyLater.current;
    if (!at || !map || !onMap) return;
    flyLater.current = null;
    map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 17) });
  }, [map, onMap, tab]);
  /**
   * Purpose: show the object of a comment chosen in the console's Comments tab: the Create tab with the object's
   * edit tool, the object selected and the map on it. A comment with a place of its own (`at`) flies the map
   * there. People who cannot edit get the object's comments in a window instead.
   */
  openCommentRef.current = (c: ProjectComment) => {
    const type = c.objectType;
    const id = c.objectId;
    const at = c.at;
    if (at) {
      flyLater.current = at;
      if (onMap && map) {
        flyLater.current = null;
        map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 17) });
      } else onTab("gis");
      focusCommentObject(type, id);
      return;
    }
    if (!editable) return setCommentsOf({ type, id });
    if (tab !== "create") onTab("create");
    if (type === "street-line") {
      const i = savedStreet.findIndex((l) => l.id === id);
      setBuild("street");
      // Opening the line brings the map onto it.
      if (i >= 0) switchStreet(i);
      return;
    }
    setBuild(type === "depot" ? "depots" : "rail");
    focusCommentObject(type, id);
  };
  /**
   * Purpose: show a stop a service line's comment names with "#": a street stop on the map, a station selected in
   * the railway tool (for people who may open it).
   */
  openStopRef.current = (st: CommentStop) => {
    if (st.at) {
      setCommentsOf(null);
      if (onMap && map) map.flyTo({ center: st.at, zoom: Math.max(map.getZoom(), 17) });
      else {
        flyLater.current = st.at;
        onTab("create");
      }
      return;
    }
    if (st.station === undefined || !editable) return;
    setCommentsOf(null);
    if (tab !== "create") onTab("create");
    setBuild("rail");
    focusCommentObject("station", st.station);
  };
  /** Purpose: open the tool a check in the bell belongs to (Create tab), so the check can show its element. */
  const reopenCheck = (source: string) => {
    if (source === "project-area") return onTab("preferences");
    // Stop spacing is measured in the GIS tab's walk analysis, which shows every pair of stops.
    if (source === "stop-spacing" || source === "transfer-walk") return onTab("gis");
    if (source === "platform-width" || source === "custom-rules") return onTab("preferences");
    if (source === "stop-length" || source === "stop-step" || source === "brt-corridor") return onTab("gis");
    if (tab !== "create") onTab("create");
    if (source === "street") {
      const i = savedStreet.findIndex((l) => l.id === lastStreetLine.current);
      setBuild("street");
      if (i >= 0 && i !== editedStreet) switchStreet(i);
    } else if (source === "rail" || source === "depots" || PLUGIN_TOOLS.some((x) => x.id === source))
      setBuild(source);
  };
  // Lines accepted from "Suggest lines" join the project's lines; the list stays open on the suggestions.
  const addStreetLines = (added: SavedStreetLine[]) =>
    drawings.set("street-lines", { lines: [...savedStreet, ...added] } satisfies StreetLinesDoc);
  const deleteStreet = (i: number) => {
    drawings.set("street-lines", { lines: savedStreet.filter((_, k) => k !== i) } satisfies StreetLinesDoc);
    switchStreet(null);
  };
  const otherStreet = useMemo(
    () => savedStreet.filter((_, i) => i !== editedStreet),
    [savedStreet, editedStreet],
  );
  // Cmd+Z (Ctrl+Z) undoes the last change to a drawing; Cmd+Shift+Z or Ctrl+Y makes it again. In a text field
  // the field's own undo applies.
  const undoRef = useRef(drawings);
  undoRef.current = drawings;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.metaKey || ev.ctrlKey) || ev.altKey) return;
      const target = ev.target as HTMLElement | null;
      if (target && (["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) || target.isContentEditable))
        return;
      const key = ev.key.toLowerCase();
      const redo = (key === "z" && ev.shiftKey) || (key === "y" && !ev.shiftKey);
      if (key !== "z" && !redo) return;
      ev.preventDefault();
      if (redo) undoRef.current.redo();
      else undoRef.current.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const hasPanel = onMap && project !== null;
  const pluginTab = projectTabs.includes(tab) ? (activeTabs.find((x) => x.id === tab) ?? null) : null;
  const tabLabel = (x: Tab) => {
    const p = activeTabs.find((y) => y.id === x) ?? PLUGIN_TABS.find((y) => y.id === x);
    if (!p) return t(`tab.${x}` as MessageKey);
    // An installed plugin's tab is named by the plugin.
    if (!p.view) return p.label;
    const key = `plugin.${p.view}.tab` as MessageKey;
    const label = t(key);
    return label === key ? p.label : label;
  };

  const tabIconAt = (x: Tab, size: number) => {
    const Icon = tabIcon(x);
    return <Icon size={size} />;
  };
  // Story mode is the Sim Lab map's: the bar shows Sim Lab chosen.
  const barTabs = projectTabs.filter((x) => !HIDDEN_TABS.includes(x));
  const barTab = tab === "story" ? "simulator" : tab;
  const tabs = (
    <TopTabs
      projectId={projectId}
      tabs={barTabs}
      tab={barTab}
      onTab={onTab}
      label={tabLabel}
      icon={tabIconAt}
    />
  );

  // Go to where another person or an agent works: their tab and tool or view, and the map to their selection or to
  // the place the agent's tool works on.
  const goToPeer = (p: Peer) => {
    const w = p.where;
    if (!w) return;
    if ((projectTabs as readonly string[]).includes(w.tab)) onTab(w.tab as Tab);
    if (w.view) {
      if (
        w.tab === "create" &&
        (["street", "rail", "depots"].includes(w.view) || PLUGIN_TOOLS.some((x) => x.id === w.view))
      )
        setBuild(w.view);
      else if (w.tab === "simulator" && ["test", "journey"].includes(w.view)) setSim(w.view as SimView);
      else if (w.tab === "gis" && ["streets", "regions", "zones"].includes(w.view)) setGis(w.view as GisView);
    }
    const b = shapeBounds(w.shape);
    if (map && b)
      map.fitBounds(
        [
          [b[0], b[1]],
          [b[2], b[3]],
        ],
        { padding: 80, maxZoom: 16 },
      );
  };

  // Where another person is, in words: the tab and the tool or view in it, and the name of what they selected.
  const peerPlace = useCallback(
    (p: Peer) => {
      const w = p.where;
      if (!w) return { where: "…", selected: null };
      const views: Record<string, string> = {
        street: t("create.street"),
        rail: t("create.rail"),
        depots: t("create.depots"),
        test: t("sim.test"),
        journey: t("sim.journey"),
        road: t("sim.road"),
        calendar: t("calrun.tab"),
        streets: t("gis.streetsView"),
        regions: t("gis.regionsView"),
        zones: t("gis.zonesView"),
      };
      const tabName = projectTabs.includes(w.tab) ? tabLabel(w.tab) : w.tab;
      const viewName = w.view
        ? (views[w.view] ?? PLUGIN_TOOLS.find((x) => x.id === w.view)?.label ?? null)
        : null;
      const o = w.object;
      const selectedName = o
        ? (commentLabels.get(objectKey(o.type as CommentObjectType, o.id)) ??
          (o.type in COMMENT_KIND ? t(COMMENT_KIND[o.type as keyof typeof COMMENT_KIND]) : null))
        : null;
      return { where: viewName ? `${tabName} · ${viewName}` : tabName, selected: selectedName };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `tabLabel` follows the language and the tabs
    [t, projectTabs, commentLabels],
  );
  const peerName = useCallback((p: Peer) => p.name || t("save.someone"), [t]);

  const top = (
    <TopBar
      brand={brand}
      short
      onHome={onHome}
      onAbout={onAbout}
      account={account}
      actions={
        project && (
          <>
            {editable && drawings.loaded && (
              <>
                <button
                  type="button"
                  className="icon-btn hidden sm:inline-flex"
                  aria-label={t("undo.undo")}
                  data-hover-label={`${t("undo.undo")} (${MOD_KEY}Z)`}
                  disabled={!drawings.canUndo}
                  onClick={drawings.undo}
                >
                  <UndoIcon />
                </button>
                <button
                  type="button"
                  className="icon-btn hidden sm:inline-flex"
                  aria-label={t("undo.redo")}
                  data-hover-label={`${t("undo.redo")} (${MOD_KEY}⇧Z)`}
                  disabled={!drawings.canRedo}
                  onClick={drawings.redo}
                >
                  <RedoIcon />
                </button>
              </>
            )}
            {drawings.loaded && typeof api.versions === "function" && (
              <button
                type="button"
                className="icon-btn"
                aria-label={t("history.title")}
                data-hover-label={t("history.title")}
                onClick={() => setHistoryOpen(true)}
              >
                <HistoryIcon />
              </button>
            )}
            <PeopleBar people={people} projectId={projectId} place={peerPlace} onGo={goToPeer} />
            {/* Help is in the account menu; the static viewer has none. */}
            {!account && <HelpMenu onTour={() => setTouring(true)} />}
            {hasPanel && (
              <button
                type="button"
                className="icon-btn md:hidden"
                aria-label={tabLabel(pluginTab ? pluginTab.id : tab)}
                aria-expanded={panelShown}
                aria-controls="side-panel"
                onClick={() => setPanelShown((v) => !v)}
              >
                <MenuIcon />
              </button>
            )}
          </>
        )
      }
    >
      <button type="button" className="icon-btn md:hidden" aria-label={t("project.back")} onClick={onHome}>
        <BackIcon />
      </button>
      <span className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-slate-700">
        {project && editable ? (
          <ProjectName api={api} project={project} onRenamed={setProject} />
        ) : (
          <span className="bidi-name truncate font-medium">{project?.name ?? "…"}</span>
        )}
        {project && !editable && (
          <span className="tag bg-slate-100 text-slate-700">
            {commenter ? t("comments.canComment") : t("project.viewOnly")}
          </span>
        )}
        {project?.visibility === "public" && (
          <span className="tag bg-blue-50 text-blue-800" title={t("project.publicNote")}>
            {t("project.public")}
            <span className="sr-only"> · {t("project.publicNote")}</span>
          </span>
        )}
      </span>
      {project && editable && drawings.loaded && (
        <SaveStatus
          drawings={drawings}
          pulse={changedNote}
          onRetry={() => {
            onRefreshSession?.();
            drawings.retry();
          }}
        />
      )}
      {tabs}
    </TopBar>
  );

  const bottomTabs = (
    <BottomTabs tabs={barTabs} tab={barTab} onTab={onTab} label={tabLabel} icon={tabIconAt} />
  );

  // The whole published network for the benefit tables, with the cost tables' line ids.
  const pluginKey = JSON.stringify(pluginLines);
  const networkTimetable = useMemo(
    () =>
      projectTimetable(
        streetLines?.lines ?? [],
        railLines ?? null,
        Object.values(pluginLines).filter((l): l is PluginLineInput => l !== null),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pluginKey` stands for the plugin lines
    [streetLines, railLines, pluginKey],
  );
  // The run's ridership, moved with the frequency elasticity on lines whose timetable changed since (#336).
  // The last finished access-to-opportunities result of the GIS tab, for who gains in the appraisal (#306).
  const [accessResult, setAccessResult] = useState<AccessResult | null>(null);
  const usedRidership = useMemo(() => {
    if (!runRidership?.departures) return runRidership;
    const w = periodWindows(preferences);
    const hours = Object.fromEntries(Object.entries(w).map(([k, [a, b]]) => [k, (b - a) / 3600]));
    const now = lineDepartures(transitOf(networkTimetable, preferences).lines, hours);
    const e = benefitParam("benefit.ridership.frequency_elasticity", "*", preferences?.values)[1];
    return withFrequency(runRidership, now, e);
  }, [runRidership, networkTimetable, preferences]);

  if (missing)
    return (
      <div className="flex h-full flex-col">
        {top}
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <h1 className="text-xl font-semibold">{t("project.notFound")}</h1>
          <p className="max-w-md text-slate-600">{t("project.notFoundHint")}</p>
          <button type="button" className="btn btn-pri" onClick={onHome}>
            {t("project.toHome")}
          </button>
        </main>
      </div>
    );

  // The modes the project plans to use (Project preferences) decide which tools Create offers: no street mode
  // planned hides the street lines, no rail mode the railway; a tool with something drawn in it stays.
  const planned = project?.modes ?? NO_MODES;
  const showStreet = plansStreet(planned) || savedStreet.length > 0;
  const hasRail = Boolean(railway?.tracks.length || railway?.stations.length);
  const showRail = plansRail(planned) || hasRail;
  // Create: a new project starts with the chooser (never one with drawings, even when the address still says
  // it is new after a reload); an existing one with the tool last used, else the one that has something drawn.
  const remembered =
    build === "street" || build === "depots"
      ? showStreet
        ? build
        : null
      : build === "rail"
        ? showRail
          ? build
          : null
        : build;
  const drawn = savedStreet.length > 0 || hasRail;
  const chosen: Build | null =
    remembered ??
    (fresh && !drawn
      ? null
      : hasRail && savedStreet.length === 0
        ? "rail"
        : showStreet
          ? "street"
          : showRail
            ? "rail"
            : null);
  const chosenPlugin = PLUGIN_TOOLS.find((x) => x.id === chosen) ?? null;
  // Line tools (ferry, cable car) have a line list: the keys of the tool's lines, and the one open
  // (the first by default, or a new one not saved yet).
  const lineTool = chosenPlugin && chosenPlugin.kit !== "service-zone" ? chosenPlugin : null;
  const toolKeys = lineTool ? toolLineKeys(pluginSaved, lineTool.id) : [];
  const picked = lineTool ? pluginLinePick[lineTool.id] : undefined;
  const lineKey = lineTool
    ? picked && (toolKeys.includes(picked) || !(picked in pluginSaved))
      ? picked
      : (toolKeys[0] ?? lineTool.id)
    : null;
  const lineList = (tool: PluginTool, key: string): KitLineList => ({
    lineId: key,
    lines: [
      ...toolKeys.map((k) => ({
        id: k,
        name: (pluginSaved[k]?.doc as { name?: string } | undefined)?.name || k,
      })),
      ...(toolKeys.includes(key)
        ? []
        : [
            {
              id: key,
              name: t(tool.kit === "straight-spans" ? "cable.lineN" : "ferry.lineN", {
                n: toolKeys.length + 1,
              }),
            },
          ]),
    ],
    onPickLine: (k) => setPluginLinePick((p) => ({ ...p, [tool.id]: k })),
    onNewLine: () => setPluginLinePick((p) => ({ ...p, [tool.id]: newToolLineKey(pluginSaved, tool.id) })),
    onDeleteLine: toolKeys.includes(key)
      ? () => {
          deletePluginLine(key);
          setPluginLinePick((p) => ({ ...p, [tool.id]: "" }));
        }
      : undefined,
    otherStops: toolKeys
      .filter((k) => k !== key)
      .flatMap((k) => {
        const d = pluginSaved[k]?.doc as
          { piers?: Pier[]; stations?: { name: string; lonlat: LonLat }[] } | undefined;
        return [...(d?.piers ?? []), ...(d?.stations ?? [])];
      }),
  });
  const panelLabel =
    tab === "simulator" || tab === "story"
      ? tabLabel(tab)
      : tab === "create"
        ? chosen === "rail"
          ? t("create.rail")
          : chosen === "depots"
            ? t("create.depots")
            : chosenPlugin
              ? chosenPlugin.label
              : t("create.street")
        : tabLabel(pluginTab ? pluginTab.id : "gis");
  const pluginLineList = Object.values(pluginLines).filter((l): l is PluginLineInput => l !== null);
  // On-demand zones of a plugin that is now off are left out of the journey planner too.
  const demandZoneList = Object.entries(demandZones)
    .filter(([id]) => toolOn(id))
    .map(([, z]) => z)
    .filter((z): z is DemandZone => z !== null);

  const body = (
    <div className="flex h-full flex-col overflow-clip">
      {top}
      {/* These notices are lines in the message console, with their buttons. */}
      {drawings.clash && (
        <ConsoleNotice
          id="project.clash"
          kind="warning"
          source={t("tab.label")}
          text={t("save.conflict", {
            who: drawings.clash.by ?? t("save.someone"),
            drawing: t(`drawing.${drawings.clash.kind}` as MessageKey),
          })}
          actions={[
            { label: t("save.keepMine"), run: drawings.keepMine },
            { label: t("save.takeTheirs"), run: drawings.takeTheirs, primary: true },
          ]}
        />
      )}
      {drawings.removal && (
        <ConsoleNotice
          id="project.bigRemoval"
          kind="warning"
          source={t("tab.label")}
          text={t("history.bigRemoval", {
            removed: drawings.removal.before - drawings.removal.after,
            total: drawings.removal.before,
          })}
          actions={[
            { label: t("history.saveAnyway"), run: drawings.saveRemoval },
            { label: t("undo.undo"), run: drawings.undo, primary: true },
          ]}
        />
      )}
      {previewed && (
        <ConsoleNotice
          id="project.versionPreview"
          kind={previewError ? "error" : "suggestion"}
          source={t("history.title")}
          text={
            previewError ??
            t("history.previewing", { n: previewed.version, when: formatDateTime(previewed.savedAt) })
          }
          actions={[
            { label: t("history.back"), run: () => setHistoryOpen(true), primary: true },
            { label: t("history.closePreview"), run: () => setPreviewed(null) },
          ]}
        />
      )}
      {historyOpen && project && typeof api.versions === "function" && (
        <VersionHistory
          api={api}
          projectId={projectId}
          drawings={drawings}
          editable={editable}
          onPreview={(v) => {
            setPreviewed(v);
            setHistoryOpen(false);
            if (!onMap) onTab("create");
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}
      {agentChat && agentChat.participants.agents.length > 0 && agentChat.summaryKeptBy === null && (
        <ConsoleNotice
          id="agentChat.noKeeper"
          kind="warning"
          source={t("agentChat.tab")}
          text={t("agentChat.keeper.missing")}
          actions={[{ label: t("agentChat.keeper.choose"), run: () => onTab("preferences"), primary: true }]}
        />
      )}
      {drawings.loadError && (
        <ConsoleNotice
          id="project.loadError"
          kind="error"
          source={t("tab.label")}
          text={t("save.loadFailed", { error: drawings.loadError })}
          actions={[{ label: t("save.retry"), run: drawings.reload }]}
        />
      )}
      {liveNote && (
        <ConsoleNotice
          id="project.liveData"
          kind="suggestion"
          source={t("data.title")}
          text={t(liveData.noImport ? "data.liveNoImport" : "data.liveNotice", {
            tiles: liveData.tiles,
            heights: liveData.heights,
          })}
          actions={[
            ...(tab !== "preferences"
              ? [
                  {
                    label: t(liveData.noImport ? "data.startImport" : "data.extendImport"),
                    run: () => onTab("preferences"),
                  },
                ]
              : []),
            { label: t("data.hideLive"), run: hideLiveNote },
          ]}
        />
      )}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-clip md:flex-row">
        <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${onMap ? "" : "hidden"}`}>
          <div
            className={
              storyShown
                ? "fixed inset-0 z-[70] bg-white [&_.maplibregl-ctrl-top-right]:hidden"
                : "relative min-h-0 flex-1"
            }
          >
            <LayerStackContext.Provider value={stackState}>
              <MapView onReady={setMap} legends={legends} />
            </LayerStackContext.Provider>
            {/* Story mode: a button under the Sim Lab map's zoom and north buttons switches to the story and back. */}
            {project && (tab === "simulator" || tab === "story") && !storyShown && (
              <MapToolGroup map={map} label={t("story.title")}>
                <MapToolButton
                  label={tab === "story" ? t("layout.storyExit") : t("layout.story")}
                  icon={tab === "story" ? <CloseIcon size={17} /> : <StoryIcon size={17} />}
                  pressed={tab === "story"}
                  testId="story-mode"
                  onClick={() => onTab(tab === "story" ? "simulator" : "story")}
                />
              </MapToolGroup>
            )}
            {storyShown && (
              <Suspense fallback={null}>
                <StoryPresenter
                  chapters={chapters}
                  index={Math.max(
                    0,
                    chapters.findIndex((c) => c.id === storyChapter?.id),
                  )}
                  onIndex={(i) => setStoryPick(chapters[i]?.id ?? null)}
                  onClose={() => setPresenting(false)}
                />
              </Suspense>
            )}
            {project && live.connected && <PeerOutlines map={map} peers={live.peers} nameOf={peerName} />}
            {project && live.connected && (
              <ShareWhere
                send={live.send}
                tab={tab}
                view={
                  tab === "create" ? (chosen ?? null) : tab === "simulator" ? sim : tab === "gis" ? gis : null
                }
                street={
                  tab === "create" &&
                  chosen === "street" &&
                  editedStreet !== null &&
                  savedStreet[editedStreet]?.id
                    ? { id: savedStreet[editedStreet]!.id!, view: line?.view ?? null }
                    : null
                }
                selected={tab === "create" ? selected : null}
              />
            )}
            {project && drawings.loaded && onMap && (
              <FleetLayer
                map={map}
                visible={isOn(stack, "element:vehicles") && tab !== "simulator"}
                depots={depotsDoc?.depots ?? NO_DEPOTS}
                streetLines={savedStreet}
                fleet={fleetRaw ? fleet : null}
                prefs={preferences?.values}
                railway={railway}
                onOpenDepots={
                  editable
                    ? () => {
                        if (tab !== "create") onTab("create");
                        setBuild("depots");
                      }
                    : undefined
                }
              />
            )}
            {/* Map pins and comments on streets, on every map tab (Map layers switches them). Tapping one opens it,
              except on the Create tab's editors, which take the taps. */}
            {project && drawings.loaded && onMap && (
              <MapComments
                map={map}
                visible={isOn(stack, "element:comments")}
                clickable={!(tab === "create" && editable)}
              />
            )}
            {project && drawings.loaded && pinned.size > 0 && (
              <PinnedLayers map={map} pinned={pinned} content={pinContent} />
            )}
            {project && drawings.loaded && onMap && (
              <HelperLayers
                map={map}
                buildings={isOn(stack, "helper:buildings")}
                streets={isOn(stack, "helper:streets")}
                railway={railway}
                streetLines={savedStreet}
                colors={helperColors}
                checkBuildings={checkBuildings}
              />
            )}
            {/* The street layout (streets, lanes, junctions, bridges, tunnels), the same on every map tab and
              read-only: on the GIS tab the street setup tool draws it itself, with its editing tools on top. */}
            {project && drawings.loaded && onMap && tab !== "gis" && (
              <Suspense fallback={null}>
                <StreetLayoutLayer
                  map={map}
                  setups={setups}
                  junctions={junctionSetups}
                  trafficSide={streetRules.traffic_side}
                />
              </Suspense>
            )}
            {/* Other projects picked in Map layers, read-only, from the snapshot saved with this project. */}
            {project && drawings.loaded && onMap && (otherProjects?.layers.length ?? 0) > 0 && (
              <OtherProjectLayers
                map={map}
                layers={otherProjects!.layers}
                isOn={(id) => isOn(stack, `project:${id}`)}
              />
            )}
            {/* The drawn network (track, stations, platforms, street lines and stops, depots) stays in view on
              every map tab: faded under the tool in use on Create, and as the backdrop elsewhere. Each kind of
              thing is switched on or off in Map layers. */}
            {project && drawings.loaded && onMap && (
              <OtherModesLayer
                map={map}
                active={
                  tab === "create" && editable && !(chosen === "street" && editedStreet === null)
                    ? (lineKey ?? chosen)
                    : null
                }
                railway={railway}
                // The line open in the street tool draws its own stops (its handles).
                streetLines={
                  tab === "create" && editable && chosen === "street" && editedStreet !== null
                    ? otherStreet
                    : savedStreet
                }
                depots={depotsDoc?.depots ?? NO_DEPOTS}
                pluginLines={pluginSaved}
              />
            )}
            {tab === "create" && (
              <CreateTools
                project={project}
                drawings={drawings}
                projectId={projectId}
                editable={editable}
                chosen={chosen}
                chosenPlugin={chosenPlugin}
                setBuild={setBuild}
                map={map}
                panel={panel}
                preferences={preferences}
                setups={setups}
                delays={delays}
                streetRules={streetRules}
                savedStreet={savedStreet}
                suggestStreet={
                  editable
                    ? { preferences, demandRuns, area: areaView?.polygons, onAdd: addStreetLines }
                    : undefined
                }
                suggestFirst={streetIndex === SUGGEST_LINES}
                openSuggest={() => switchStreet(SUGGEST_LINES)}
                editedStreet={editedStreet}
                streetSwitch={streetSwitch}
                frameStreet={framePick === streetSwitch}
                onStreetFramed={() => setFramePick(-1)}
                switchStreet={switchStreet}
                setLine={setLine}
                saveStreet={saveStreet}
                deleteStreet={deleteStreet}
                otherStreet={otherStreet}
                pickDepot={pickDepot}
                railTopology={railTopology}
                setRailTopology={setRailTopology}
                depotsDoc={depotsDoc}
                depots={depotsDoc?.depots ?? NO_DEPOTS}
                designValues={designValues}
                designTexts={designTexts}
                switchChoice={switchChoice}
                existingRailways={existingRailways}
                area={areaView?.polygons}
                onOpenArea={() => onTab("preferences")}
                railway={railway}
                lineKey={lineKey}
                toolKeys={toolKeys}
                pluginSaved={pluginSaved}
                savePluginLine={savePluginLine}
                lineList={lineList}
                setDemandZones={setDemandZones}
              />
            )}
            {tab === "gis" && (
              <GisTools
                project={project}
                drawings={drawings}
                api={api}
                projectId={projectId}
                gis={gis}
                editable={editable}
                map={map}
                panel={panel}
                regions={regions}
                regionCurrency={currency?.code ?? costInfo?.currency ?? null}
                networkTimetable={networkTimetable}
                preferences={preferences}
                setups={setups}
                changeSetups={changeSetups}
                junctionSetups={junctionSetups}
                changeJunctions={changeJunctions}
                delays={delays}
                trafficSide={streetRules.traffic_side}
                savedStreet={savedStreet}
              />
            )}
            {project && drawings.loaded && pluginTab?.view === "cargo-bike" && (
              <Suspense fallback={null}>
                <CargoBikeTab
                  key={`${projectId}-${drawings.generation("cargo-bike")}`}
                  map={map}
                  panel={panel}
                  doc={drawings.doc<CargoBikeDoc>("cargo-bike")}
                  onDoc={editable ? (d) => drawings.set("cargo-bike", d) : undefined}
                  setups={setups}
                  currency={currency}
                />
              </Suspense>
            )}
            {project && tab === "simulator" && sim === "journey" && (
              <Suspense fallback={null}>
                <JourneyOnDay
                  map={map}
                  panel={panel}
                  savedStreet={savedStreet}
                  weekdayRail={railLines}
                  railway={railway}
                  cal={calendarFrom(preferences)}
                  years={simulationYearsFrom(preferences)}
                  values={preferences?.values ?? null}
                  pluginLines={pluginLineList}
                  demandZones={demandZoneList}
                  sameNameM={sameNameStationM(preferences?.values)}
                  projectSettings={journeySettings}
                  stationNet={stationNet}
                  schematic={drawings.doc<SchematicDoc>("schematic")}
                  fares={drawings.doc<FaresDoc>("fares")}
                  farePrices={farePrices}
                  parkValues={parkValues}
                />
              </Suspense>
            )}
          </div>
          {/* App settings: the messages of the map tools, docked under the map instead of floating over it. */}
          {onMap && <MessageConsole comments={consoleComments} agentChat={agentChat} />}
        </div>

        {!onMap && project && tab === "preferences" && (
          <div className="min-h-0 flex-1">
            <LoadingScreen>
              <ProjectPreferences
                key={project.updatedAt}
                api={api}
                project={project}
                onSaved={setProject}
                preferences={drawings.loaded ? preferences : null}
                onPreferences={drawings.loaded ? (d) => drawings.set("preferences", d) : undefined}
                currency={currencyState}
                fleet={drawings.loaded ? fleet : null}
                onFleet={drawings.loaded ? (d) => drawings.set("fleet", d) : undefined}
                depots={depotsDoc?.depots ?? NO_DEPOTS}
                country={placeCountry}
                place={climateAt}
                climateLines={climateLines}
                onTab={onTab}
                onRecalculate={resultsStale ? startCalculation : null}
                chatSharing={agentChat ? <AgentChatSharing chat={agentChat} /> : null}
                mapData={
                  <MapDataPanel
                    key={projectId}
                    api={geodata}
                    onOsmImport={(id) => setDataProject(projectId, id)}
                    onTerrainImports={setTerrainImports}
                  />
                }
                imports={
                  drawings.loaded && editable ? (
                    <Suspense fallback={null}>
                      <TrackImport
                        railway={railway}
                        onRailway={(d) => drawings.set("railway", d)}
                        optsKey={`msl.rail.new.${projectId}`}
                      />
                    </Suspense>
                  ) : null
                }
                mapExports={
                  drawings.loaded && calculated.ready ? (
                    // Its own wait, so the rest of the preferences show while the export code loads.
                    <Suspense fallback={null}>
                      {railwayNotice}
                      <MapExports
                        railway={calculated.doc}
                        streetLines={streetLines}
                        pluginLines={pluginLineList}
                        pluginTools={pluginSaved}
                        prefs={preferences?.values}
                        doc={drawings.doc<SchematicDoc>("schematic")}
                        projectName={project.name}
                      />
                    </Suspense>
                  ) : null
                }
              />
            </LoadingScreen>
          </div>
        )}
        {!onMap && project && drawings.loaded && pluginTab?.ui && (
          <PluginFrame
            plugin={activePlugins.find((p) => p.id === pluginTab.plugin)!}
            tab={pluginTab}
            data={{ timetable: networkTimetable, streetLines: streetLines?.lines ?? [] }}
          />
        )}
        {!onMap && tab === "schematic" && (
          <div className="flex min-h-0 flex-1 flex-col">
            {project && drawings.loaded ? (
              <div className="min-h-0 flex-1">
                <LoadingScreen>
                  {/* Drawn at once from the service lines as they are; the strip maps' rail details come from
                      the railway as last calculated. */}
                  <Schematic
                    railway={railway}
                    detailsRailway={calculated.ready && !calculated.pending ? calculated.doc : null}
                    streetLines={streetLines}
                    pluginLines={pluginLineList}
                    pluginTools={pluginSaved}
                    prefs={preferences?.values}
                    doc={drawings.doc<SchematicDoc>("schematic")}
                    onDoc={editable ? (d) => drawings.set("schematic", d) : undefined}
                    projectName={project.name}
                    onCreate={editable ? () => onTab("create") : undefined}
                  />
                </LoadingScreen>
              </div>
            ) : (
              <p role="status" className="mt-6 text-center text-slate-500">
                {t("common.loading")}
              </p>
            )}
          </div>
        )}
        {!onMap && tab === "tables" && (
          <TablesTab
            project={project}
            drawings={drawings}
            editable={editable}
            calculated={calculated}
            tablesView={tablesView}
            tablesParts={tablesParts}
            setTablesView={setTablesView}
            setTablesParts={setTablesParts}
            streetLines={streetLines}
            railwayNotice={railwayNotice}
            calcStreetLines={calcStreetLines}
            calcPluginSaved={calcPluginSaved}
            calcPreferences={calcPreferences}
            setPreferencesInTab={setPreferencesInTab}
            riders={riders}
            benefitEstimate={benefitEst}
            setEnergyEst={setEnergyEst}
            currency={currency}
            onCostEstimate={onCostEstimate}
            projectCountry={calendarFrom(preferences).country ?? placeCountry}
            results={results}
            benefitsApiOfProject={benefitsApiOfProject}
            networkTimetable={networkTimetable}
            regions={regions}
            benefitsDoc={benefitsDoc}
            costInfo={costInfo}
            onBenefitEstimate={onBenefitEstimate}
            usedRidership={usedRidership}
            accessResult={accessResult}
            demandRuns={demandRuns}
            lineDesigns={lineDesigns}
            setups={setups}
            stopAccess={stopAccess}
            lineCapacities={demandCapacities}
            benefitEst={benefitEst}
            calcPluginLineList={calcPluginLineList}
            farePrices={farePrices}
            setFareInput={setFareInput}
            appraisalCosts={appraisalCosts}
            fareInput={fareInput}
            energyEst={energyEst}
            appraisalFacts={appraisalFacts}
          />
        )}
        {!project && !missing && (
          <p role="status" className="absolute inset-x-0 top-4 text-center text-slate-500">
            {t("common.loading")}
          </p>
        )}

        {hasPanel && panelShown && (
          <div
            className="fixed inset-0 z-40 bg-slate-900/30 md:hidden"
            aria-hidden="true"
            onClick={() => setPanelShown(false)}
          />
        )}
        {hasPanel && (
          <aside
            id="side-panel"
            aria-label={panelLabel}
            data-tour="panel"
            className={`${panelShown ? "flex" : "hidden"} fixed inset-y-0 end-0 z-50 w-[min(24rem,88vw)] flex-col overflow-hidden border-s border-slate-200 bg-white shadow-[-4px_0_20px_rgba(15,23,42,.18)] md:static md:z-auto md:flex md:shrink-0 md:shadow-none ${tab === "simulator" && sim === "journey" ? "md:w-[26rem]" : "md:w-96"}`}
          >
            <div className="flex shrink-0 justify-end p-1 md:hidden">
              <button
                type="button"
                className="icon-btn"
                aria-label={t("common.close")}
                onClick={() => setPanelShown(false)}
              >
                <CloseIcon />
              </button>
            </div>
            {tab === "simulator" && (
              <ViewSwitch<SimView>
                label={tabLabel("simulator")}
                onChoose={setSim}
                views={[
                  { id: "test", label: t("sim.test"), chosen: sim === "test" },
                  {
                    id: "journey",
                    label: t("sim.journey"),
                    chosen: sim === "journey",
                    ...(fullSim ? {} : { disabled: t("simlab.journeyFirst") }),
                  },
                ]}
              />
            )}
            {tab === "gis" && (
              <ViewSwitch<GisView>
                label={tabLabel("gis")}
                onChoose={setGis}
                views={[
                  { id: "streets", label: t("gis.streetsView"), chosen: gis === "streets" },
                  { id: "regions", label: t("gis.regionsView"), chosen: gis === "regions" },
                  { id: "zones", label: t("gis.zonesView"), chosen: gis === "zones" },
                ]}
              />
            )}
            {tab === "create" && editable && (
              <ViewSwitch<Build>
                label={tabLabel("create")}
                onChoose={setBuild}
                views={[
                  ...(showStreet
                    ? [
                        {
                          id: "street",
                          label: t("create.street"),
                          chosen: chosen === "street" || chosen === "depots",
                        },
                      ]
                    : []),
                  ...(showRail ? [{ id: "rail", label: t("create.rail"), chosen: chosen === "rail" }] : []),
                  ...PLUGIN_TOOLS.map((x) => ({ id: x.id, label: x.label, chosen: chosen === x.id })),
                ]}
              />
            )}
            {/* Scrolls on its own, both ways for text wider than the panel, and never scrolls the page or the map. */}
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
              {tab === "simulator" && (
                <SimulatorPanel
                  project={project}
                  drawings={drawings}
                  results={results}
                  fleet={drawings.loaded ? fleet : null}
                  usedRidership={usedRidership}
                  networkTimetable={networkTimetable}
                  regions={regions}
                  benefitsDoc={benefitsDoc}
                  sim={sim}
                  editable={editable}
                  onTab={onTab}
                  map={map}
                  preferences={preferences}
                  railway={railway}
                  streetLines={streetLines}
                  depotsDoc={depotsDoc}
                  setups={setups}
                  junctionSetups={junctionSetups}
                  corridors={drawings.doc<SignalCorridorsDoc>("signal-corridors")?.corridors}
                  simulations={simulations}
                  onSimulations={(l) => setFullSim(hasFullSimulation(l))}
                  tableFigures={tableFigures}
                  costCurrency={costInfo?.currency ?? null}
                />
              )}
              {tab === "create" && !editable && (
                <div className="px-4 py-5 md:px-5">
                  <h2 className="text-lg font-semibold">
                    {commenter ? t("comments.canComment") : t("create.readOnlyTitle")}
                  </h2>
                  <p className="mt-1 text-slate-600">
                    {commenter ? t("comments.canCommentNote") : t("create.readOnly")}
                  </p>
                  {drawings.loaded && (
                    <div className="mt-5 border-t border-slate-200 pt-5">
                      <CommentsPanel objects={commentableObjects(t, railway, streetLines, depotsDoc)} />
                    </div>
                  )}
                </div>
              )}
              {tab === "create" && editable && chosen === null && (
                <div className="flex flex-col gap-3 px-4 py-5 md:px-5">
                  <p className="text-slate-600">{t("create.chooseFirst")}</p>
                  {project && !project.areaName && (
                    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                      <p className="min-w-48 flex-1 text-xs text-slate-700">{t("create.noArea")}</p>
                      <button type="button" className="btn min-h-10" onClick={() => onTab("gis")}>
                        {t("create.setArea")}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {/* The street line tool, railway editor, journey planner and street setup render their panels here. */}
              <div key={`${tab}-${sim}-${chosen}-${gis}`} ref={setPanel} />
              {tab === "gis" && (
                <GisPanel
                  project={project}
                  drawings={drawings}
                  gis={gis}
                  editable={editable}
                  walkOpen={walkOpen}
                  setWalkOpen={setWalkOpen}
                  map={map}
                  fetchPeople={fetchPeople}
                  streetLines={streetLines}
                  railway={railway}
                  preferences={preferences}
                  junctionSetups={junctionSetups}
                  results={results}
                  population={population}
                  setPopulationVersion={setPopulationVersion}
                  networkTimetable={networkTimetable}
                  benefitsApi={benefitsApiOfProject}
                  onAccess={setAccessResult}
                />
              )}
              {tab === "story" && (
                <Suspense fallback={null}>
                  <StoryPanel
                    chapters={chapters}
                    picked={storyChapter?.id ?? null}
                    onPick={setStoryPick}
                    onPresent={startStory}
                    onChapters={saveChapters}
                    newChapter={
                      map
                        ? (title) => (madeChapter.current = chapterFrom(viewOf(map), stack, title))
                        : undefined
                    }
                    onView={
                      map && saveChapters
                        ? (id, use) =>
                            saveChapters(
                              chapters.map((c) =>
                                c.id !== id ? c : use ? { ...c, view: viewOf(map) } : withoutView(c),
                              ),
                            )
                        : undefined
                    }
                  />
                </Suspense>
              )}
            </div>
          </aside>
        )}
      </main>
      {(calculated.stale || (others.stale && !othersAdopting)) && !calcBusy && (
        <ConsoleNotice
          id="project.resultsStale"
          kind="warning"
          source={t("console.source.results")}
          text={t("results.staleBar")}
          actions={[{ label: t("results.recalculate"), run: startCalculation, primary: true }]}
        />
      )}
      {/* On the tabs without a map, the message console sits at the bottom of the page. */}
      {!onMap && <MessageConsole comments={consoleComments} agentChat={agentChat} />}
      {bottomTabs}
      {touring && <Tour steps={PROJECT_TOUR} onTab={onTab} onClose={() => setTouring(false)} />}
      {commentsOf && project && (
        <Dialog
          title={
            commentLabels.get(objectKey(commentsOf.type, commentsOf.id)) ?? t(COMMENT_KIND[commentsOf.type])
          }
          subtitle={`${t(COMMENT_KIND[commentsOf.type])} · ${t("comments.title")}`}
          onClose={() => setCommentsOf(null)}
        >
          <ObjectComments type={commentsOf.type} id={commentsOf.id} />
        </Dialog>
      )}
    </div>
  );
  // The catalogue vehicles the project does not use (Project preferences → Vehicles), and the modes it plans to
  // use, reach the line tools.
  return (
    <ScenariosContext.Provider value={scenarios}>
      <PlannedModesProvider value={planned}>
        <WeekendContext.Provider value={weekend}>
          <VehiclesOffContext.Provider value={vehiclesOff}>
            <CommentsProvider
              api={commentsApi}
              canComment={project ? can.comment(project) : false}
              canModerate={project ? can.moderateComments(project) : false}
              userId={userId}
              ping={live.commentsPing}
              stopsOf={lineStops}
              onStop={(st) => openStopRef.current?.(st)}
            >
              <ChecksProvider
                key={projectId}
                onReopen={editable ? reopenCheck : undefined}
                settings={checkSettings}
              >
                <JobsProvider key={projectId}>
                  <SimulationFindingsProvider>
                    <LiveSelectionContext.Provider value={setSelected}>{body}</LiveSelectionContext.Provider>
                    {/* The tabs' calculations show in the message console whichever tab is open. */}
                    <CalcJob projectId={projectId} />
                    {/* The agents in the project read the checks and console messages this page shows. */}
                    {project && !STATIC_VIEWER && <ShareReport sendReport={live.sendReport} />}
                    {project && !STATIC_VIEWER && (
                      <ImportsWatcher api={geodata} population={population} editable={editable} />
                    )}
                    {project && !STATIC_VIEWER && <RunsWatcher projectId={projectId} />}
                    {project && !STATIC_VIEWER && (
                      <ClimateKeeper
                        place={climateAt}
                        bbox={areaView?.bbox}
                        polygons={areaView?.polygons}
                        preferences={preferences}
                        onPreferences={
                          editable && drawings.loaded
                            ? (d: PreferencesDoc) => drawings.set("preferences", d)
                            : undefined
                        }
                      />
                    )}
                    {project && (
                      <StopSpacingChecks
                        streetLines={streetLines}
                        railway={railway}
                        values={preferences?.values}
                      />
                    )}
                    {project && (
                      <TransferWalkChecks
                        streetLines={streetLines}
                        railway={railway}
                        values={preferences?.values}
                      />
                    )}
                    {project && <PlatformWidthChecks railway={railway} values={designValues} />}
                    {project && (
                      <StopBuildChecks
                        streetLines={streetLines}
                        values={preferences?.values}
                        onSetStop={editable && drawings.loaded ? setStopBuild : undefined}
                        openLine={editedStreet}
                      />
                    )}
                    {project && <BrtChecks streetLines={streetLines} />}
                    {project && (
                      <EmptyLineChecks
                        streetLines={streetLines}
                        editing={tab === "create" ? streetIndex : null}
                      />
                    )}
                    {project && (
                      <CustomRuleChecks rules={customRules} streetLines={streetLines} railway={railway} />
                    )}
                    {areaView && (
                      <AreaChecks
                        polygons={areaView.polygons}
                        docs={{
                          streetLines,
                          railway,
                          depots: depotsDoc,
                          cargoBike: drawings.doc<CargoBikeDoc>("cargo-bike"),
                          pluginLines: drawings.doc<PluginLinesDoc>("plugin-lines"),
                        }}
                      />
                    )}
                  </SimulationFindingsProvider>
                </JobsProvider>
              </ChecksProvider>
            </CommentsProvider>
          </VehiclesOffContext.Provider>
        </WeekendContext.Provider>
      </PlannedModesProvider>
    </ScenariosContext.Provider>
  );
}

/** Purpose: how the project's drawings stand against the server, beside the project name. */
function SaveStatus({
  drawings,
  onRetry,
  pulse,
}: {
  drawings: Drawings;
  onRetry: () => void;
  /** Someone else's save just loaded here: the check mark pulses in their colour, with what they saved. */
  pulse: { text: string; colour: string } | null;
}) {
  const { t } = useI18n();
  const s = drawings.status;
  // Changes kept on this device came back on opening: say so for a while.
  const [restoredNote, setRestoredNote] = useState(false);
  useEffect(() => {
    if (!drawings.restored) return;
    setRestoredNote(true);
    const timer = setTimeout(() => setRestoredNote(false), 10_000);
    return () => clearTimeout(timer);
  }, [drawings.restored]);
  if (s === "conflict") return null;
  // A symbol only (green check, grey arrows, yellow warning, red error) to leave the top bar to the project and
  // its tabs; the words are its tooltip and are read out.
  const failed = s === "failed";
  const text = failed
    ? t("save.failed", { error: drawings.error ?? "" })
    : restoredNote && (s === "saved" || s === "saving")
      ? t("save.restored")
      : s === "saved"
        ? t("save.saved")
        : s === "saving"
          ? t("save.saving")
          : t("save.offline");
  const icon = failed ? (
    <ErrorIcon />
  ) : s === "offline" ? (
    <WarningIcon />
  ) : s === "saving" ? (
    <SyncIcon />
  ) : (
    <CheckCircleIcon />
  );
  const colour = failed
    ? "text-red-600"
    : s === "offline"
      ? "text-amber-500"
      : s === "saving"
        ? "text-slate-400"
        : "text-green-600";
  // A refused save never reads as saved: its symbol is a button that tries again.
  if (failed)
    return (
      <button
        type="button"
        className={`icon-btn shrink-0 ${colour}`}
        aria-label={`${text} · ${t("save.retry")}`}
        data-tour="save"
        onClick={onRetry}
      >
        {icon}
        <span role="status" className="sr-only">
          {text}
        </span>
      </button>
    );
  const pulsing = pulse && s === "saved" && !restoredNote;
  return (
    <span
      title={pulsing ? pulse.text : text}
      data-tour="save"
      data-save-status={s}
      data-testid={pulsing ? "live-changed" : undefined}
      className={`relative inline-flex h-8 w-7 shrink-0 items-center justify-center ${pulsing ? "" : colour}`}
      style={pulsing ? { color: pulse.colour } : undefined}
    >
      {pulsing && (
        <span
          aria-hidden="true"
          className="absolute inset-1 rounded-full opacity-40 motion-safe:animate-ping"
          style={{ backgroundColor: pulse.colour }}
        />
      )}
      <span className="relative inline-flex">{icon}</span>
      <span role="status" className="sr-only">
        {pulsing ? pulse.text : text}
      </span>
    </span>
  );
}

/**
 * Purpose: the ISO alpha-2 code of the country at a place (rounded to about a kilometre, asked once per place),
 * or null while unknown or at sea.
 */
function usePlaceCountry(place: readonly [number, number] | null): string | null {
  const [code, setCode] = useState<{ key: string; iso2: string | null } | null>(null);
  const key = place ? `${place[0].toFixed(2)},${place[1].toFixed(2)}` : null;
  useEffect(() => {
    if (!place || !key || code?.key === key) return;
    let stop = false;
    ECONOMY.countryAt([place[0], place[1]])
      .then((c) => {
        if (!stop) setCode({ key, iso2: c.iso2 });
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the place; `code` is what this effect sets
  }, [key]);
  return code && code.key === key ? code.iso2 : null;
}
