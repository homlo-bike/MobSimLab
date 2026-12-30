// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Map as MapLibreMap } from "maplibre-gl";
import { type ComponentProps, type Context, type ElementType, Suspense } from "react";
import { PeerOutlines } from "../collab/PeerOutlines";
import { ShareWhere } from "../collab/ShareWhere";
import type { useLive } from "../collab/live";
import type { CargoBikeDoc } from "../features/cargo-bike/model";
import { MapComments } from "../features/comments/MapComments";
import type { SavedDepot } from "../features/depots/types";
import type { Network } from "../features/railways/types";
import type { SavedStreetLine } from "../features/street-lines/saved";
import type { DelayShares } from "../features/street-lines/types";
import type { StreetSetup } from "../features/street-setup/types";
import type { FaresDoc } from "../features/fares/model";
import type { SchematicDoc } from "../features/schematic/Schematic";
import { isOn, type LayerStack } from "../map/layerStack";
import { LayerStackContext } from "../map/layerStackContext";
import { MapToolButton, MapToolGroup } from "../map/MapTools";
import { MapView } from "../map/MapView";
import type { Project } from "../projects/api";
import { useI18n } from "../i18n/i18n";
import { CloseIcon, StoryIcon } from "../shell/icons";
import type { SavedPluginLine } from "../kits/saved";
import { lazyNamed } from "../shell/lazy";
import { MessageConsole } from "../shell/messageConsole";
import type { Tab } from "../shell/route";
import { calendarFrom, simulationYearsFrom } from "./calendar";
import { CreateTools } from "./CreateTools";
import { FleetLayer } from "./FleetLayer";
import { type GisView, GisTools } from "./GisTools";
import { HelperLayers } from "./HelperLayers";
import { OtherModesLayer } from "./OtherModesLayer";
import { OtherProjectLayers } from "./OtherProjectLayers";
import { PinnedLayers } from "./PinnedLayers";
import { sameNameStationM } from "./preferences";
import type { SimView } from "./SimulatorPanel";
import { wantPopulation } from "./linkFocus";
import { showPreferencesSection } from "./prefsSection";
import { SUGGEST_LINES, type useCreateTools } from "./useCreateTools";
import type { Drawings } from "./useDrawings";
import type { useStoryMap } from "./useStoryMap";

// Downloaded when first opened, so opening a project fetches only the tab shown.
const CargoBikeTab = lazyNamed(() => import("../features/cargo-bike/CargoBikeTab"), "CargoBikeTab");
const JourneyOnDay = lazyNamed(() => import("../features/journey-planner/JourneyOnDay"), "JourneyOnDay");
const StreetLayoutLayer = lazyNamed(
  () => import("../features/street-layout/StreetLayoutLayer"),
  "StreetLayoutLayer",
);
const StoryPresenter = lazyNamed(() => import("../features/story/StoryPresenter"), "StoryPresenter");

const NO_DEPOTS: SavedDepot[] = [];

type P<C extends ElementType> = ComponentProps<C>;
type CT = P<typeof CreateTools>;
type ContextValue<C> = C extends Context<infer V> ? V : never;
type Live = ReturnType<typeof useLive>;
type StoryMap = ReturnType<typeof useStoryMap>;
type CreateToolsState = ReturnType<typeof useCreateTools>;

/** What the map area of a project's page shows: the project's state, worked out by the Workspace. */
export type WorkspaceMapProps = {
  /** Whether the tab open shows the map; the map stays mounted, hidden, on the other tabs. */
  onMap: boolean;
  tab: Tab;
  onTab: (tab: Tab) => void;
  project: Project | null;
  projectId: string;
  editable: boolean;
  /** On a phone, which has no Create tab. */
  phone: boolean;
  drawings: Drawings;
  api: P<typeof GisTools>["api"];
  map: MapLibreMap | null;
  setMap: P<typeof MapView>["onReady"];
  /** The side panel's slot, where the map tools render their panels. */
  panel: HTMLElement | null;
  legends: P<typeof MapView>["legends"];
  /** The Map layers list the map's layer button shows. */
  stackState: ContextValue<typeof LayerStackContext>;
  stack: LayerStack;
  /** The story is presented full screen. */
  storyShown: boolean;
  chapters: StoryMap["chapters"];
  storyChapter: StoryMap["storyChapter"];
  setStoryPick: StoryMap["setStoryPick"];
  setPresenting: StoryMap["setPresenting"];
  live: Live;
  peerName: P<typeof PeerOutlines>["nameOf"];
  sim: SimView;
  gis: GisView;
  /** Shows a view of the GIS tab (Suggest lines opens Population when it has no population data). */
  setGis: (view: GisView) => void;
  selected: P<typeof ShareWhere>["selected"];
  line: CreateToolsState["line"];
  depotsDoc: CT["depotsDoc"];
  /** The fleet as saved, or nothing when the project has none yet. */
  fleetRaw: unknown;
  fleet: NonNullable<P<typeof FleetLayer>["fleet"]>;
  backdropValues: P<typeof FleetLayer>["prefs"];
  backdropRailway: Network | null;
  pinned: P<typeof PinnedLayers>["pinned"];
  pinContent: P<typeof PinnedLayers>["content"];
  helperColors: P<typeof HelperLayers>["colors"];
  checkBuildings: P<typeof HelperLayers>["checkBuildings"];
  junctionSetups: P<typeof GisTools>["junctionSetups"];
  otherProjects: { layers: P<typeof OtherProjectLayers>["layers"] } | null;
  /** The plugin tab open, if one is. */
  pluginTab: { view?: string } | null;
  chosen: CT["chosen"];
  chosenPlugin: CT["chosenPlugin"];
  setBuild: CT["setBuild"];
  preferences: CT["preferences"];
  setups: StreetSetup[];
  delays: DelayShares;
  streetRules: CT["streetRules"];
  savedStreet: SavedStreetLine[];
  simRiders: NonNullable<CT["suggestStreet"]>["simulated"];
  demandRuns: NonNullable<CT["suggestStreet"]>["demandRuns"];
  areaView: { polygons: CT["area"] } | null | undefined;
  addStreetLines: NonNullable<CT["suggestStreet"]>["onAdd"];
  /** The street line chosen in the street tool's list. */
  streetIndex: number | null;
  editedStreet: CT["editedStreet"];
  streetSwitch: CT["streetSwitch"];
  framePick: number;
  setFramePick: (n: number) => void;
  switchStreet: CT["switchStreet"];
  setLine: CT["setLine"];
  saveStreet: CT["saveStreet"];
  deleteStreet: CT["deleteStreet"];
  cancelStreet: CT["cancelStreet"];
  streetIsNew: CT["streetIsNew"];
  otherStreet: CreateToolsState["otherStreet"];
  pickDepot: CT["pickDepot"];
  railTopology: CT["railTopology"];
  setRailTopology: CT["setRailTopology"];
  designValues: CT["designValues"];
  designTexts: CT["designTexts"];
  switchChoice: CT["switchChoice"];
  existingRailways: CT["existingRailways"];
  railway: Network | null;
  lineKey: CT["lineKey"];
  toolKeys: CT["toolKeys"];
  pluginSaved: Record<string, SavedPluginLine>;
  savePluginLine: CT["savePluginLine"];
  lineList: CT["lineList"];
  setDemandZones: CT["setDemandZones"];
  regions: P<typeof GisTools>["regions"];
  currency: P<typeof CargoBikeTab>["currency"];
  costInfo: { currency?: string | null } | null;
  networkTimetable: P<typeof GisTools>["networkTimetable"];
  changeSetups: P<typeof GisTools>["changeSetups"];
  changeJunctions: P<typeof GisTools>["changeJunctions"];
  railLines: P<typeof JourneyOnDay>["weekdayRail"];
  pluginLineList: P<typeof JourneyOnDay>["pluginLines"];
  demandZoneList: P<typeof JourneyOnDay>["demandZones"];
  journeySettings: P<typeof JourneyOnDay>["projectSettings"];
  stationNet: P<typeof JourneyOnDay>["stationNet"];
  farePrices: P<typeof JourneyOnDay>["farePrices"];
  parkValues: P<typeof JourneyOnDay>["parkValues"];
  consoleComments: NonNullable<P<typeof MessageConsole>>["comments"];
  agentChat: NonNullable<P<typeof MessageConsole>>["agentChat"];
};

/**
 * The map area of a project's page: the map, kept mounted (hidden on the tabs without a map) so it does not
 * reload, with the layers drawn over it on every map tab, the tools of the tab open, the story presenter, the
 * others' outlines, and the message console docked under it. Renders only; all state stays in the Workspace.
 */
export function WorkspaceMap({
  onMap,
  tab,
  onTab,
  project,
  projectId,
  editable,
  phone,
  drawings,
  api,
  map,
  setMap,
  panel,
  legends,
  stackState,
  stack,
  storyShown,
  chapters,
  storyChapter,
  setStoryPick,
  setPresenting,
  live,
  peerName,
  sim,
  gis,
  setGis,
  selected,
  line,
  depotsDoc,
  fleetRaw,
  fleet,
  backdropValues,
  backdropRailway,
  pinned,
  pinContent,
  helperColors,
  checkBuildings,
  junctionSetups,
  otherProjects,
  pluginTab,
  chosen,
  chosenPlugin,
  setBuild,
  preferences,
  setups,
  delays,
  streetRules,
  savedStreet,
  simRiders,
  demandRuns,
  areaView,
  addStreetLines,
  streetIndex,
  editedStreet,
  streetSwitch,
  framePick,
  setFramePick,
  switchStreet,
  setLine,
  saveStreet,
  deleteStreet,
  cancelStreet,
  streetIsNew,
  otherStreet,
  pickDepot,
  railTopology,
  setRailTopology,
  designValues,
  designTexts,
  switchChoice,
  existingRailways,
  railway,
  lineKey,
  toolKeys,
  pluginSaved,
  savePluginLine,
  lineList,
  setDemandZones,
  regions,
  currency,
  costInfo,
  networkTimetable,
  changeSetups,
  changeJunctions,
  railLines,
  pluginLineList,
  demandZoneList,
  journeySettings,
  stationNet,
  farePrices,
  parkValues,
  consoleComments,
  agentChat,
}: WorkspaceMapProps) {
  const { t } = useI18n();
  return (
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
            prefs={backdropValues}
            railway={backdropRailway}
            onOpenDepots={
              editable && !phone
                ? () => {
                    if (tab !== "create") onTab("create");
                    setBuild("depots");
                  }
                : undefined
            }
          />
        )}
        {/* Map pins and comments on streets, on every map tab (Map layers switches them). Tapping one opens it;
          on the Create tab's editors the tap is kept from the tool under it. */}
        {project && drawings.loaded && onMap && (
          <MapComments
            map={map}
            visible={isOn(stack, "element:comments")}
            toolsTakeTaps={tab === "create" && editable}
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
            railway={backdropRailway}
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
            railway={backdropRailway}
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
                ? {
                    preferences,
                    simulated: simRiders,
                    demandRuns,
                    area: areaView?.polygons,
                    onAdd: addStreetLines,
                    onOpenPopulation: () => {
                      wantPopulation();
                      setGis("regions");
                      onTab("gis");
                    },
                  }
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
            cancelStreet={cancelStreet}
            streetIsNew={streetIsNew}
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
            onOpenArea={() => {
              showPreferencesSection(projectId, "area");
              onTab("preferences");
            }}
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
  );
}
