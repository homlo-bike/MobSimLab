// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type ComponentProps,
  type Dispatch,
  type ElementType,
  type RefObject,
  type SetStateAction,
  Suspense,
} from "react";
import { CommentsPanel } from "../features/comments/CommentsPanel";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import type { SignalCorridorsDoc } from "../features/signal-plan/types";
import { chapterFrom, viewOf, withoutView } from "../features/story/story";
import { useI18n } from "../i18n/i18n";
import type { LayerStack } from "../map/layerStack";
import { ChevronDownIcon, CloseIcon } from "../shell/icons";
import type { Project } from "../projects/api";
import { lazyNamed } from "../shell/lazy";
import type { Tab } from "../shell/route";
import { GisPanel } from "./GisPanel";
import type { GisView } from "./GisTools";
import { type SimView, SimulatorPanel } from "./SimulatorPanel";
import type { Build, useCreateTools } from "./useCreateTools";
import type { Drawings } from "./useDrawings";
import type { useStoryMap } from "./useStoryMap";
import { ViewSwitch } from "./WorkspaceTabs";

// Downloaded when first opened, so opening a project fetches only the tab shown.
const StoryPanel = lazyNamed(() => import("../features/story/StoryPanel"), "StoryPanel");

type P<C extends ElementType> = ComponentProps<C>;
type SP = P<typeof SimulatorPanel>;
type GP = P<typeof GisPanel>;
type CT = ReturnType<typeof useCreateTools>;
type StoryMap = ReturnType<typeof useStoryMap>;

/** What the side panel of a project's map tabs shows: the project's state, worked out by the Workspace. */
export type SidePanelProps = {
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** The name of a tab, as the tab bar shows it. */
  tabLabel: (tab: Tab) => string;
  /** The plugin tab open, if one is. */
  pluginTab: { id: string } | null;
  project: Project | null;
  drawings: Drawings;
  editable: boolean;
  /** May comment but not edit. */
  commenter: boolean;
  map: MapLibreMap | null;
  /** On a phone: whether the sheet is shown. */
  panelShown: boolean;
  setPanelShown: Dispatch<SetStateAction<boolean>>;
  /** On a phone: the sheet pulled up to the top instead of half height. */
  sheetFull: boolean;
  setSheetFull: Dispatch<SetStateAction<boolean>>;
  /** Where a pull of the sheet's top edge started. */
  sheetPull: RefObject<{ y: number } | null>;
  /** Takes the slot where the map tools render their panels. */
  setPanel: (el: HTMLElement | null) => void;
  sim: SimView;
  setSim: (view: SimView) => void;
  /** Whether the journey planner view can open. */
  fullSim: boolean;
  gis: GisView;
  setGis: (view: GisView) => void;
  chosen: CT["chosen"];
  chosenPlugin: CT["chosenPlugin"];
  setBuild: CT["setBuild"];
  showStreet: boolean;
  showRail: boolean;
  PLUGIN_TOOLS: readonly { id: string; label: string }[];
  results: SP["results"];
  fleet: SP["fleet"];
  usedRidership: SP["usedRidership"];
  networkTimetable: SP["networkTimetable"];
  regions: SP["regions"];
  benefitsDoc: SP["benefitsDoc"];
  preferences: SP["preferences"];
  railway: SP["railway"];
  streetLines: StreetLinesDoc | null;
  pluginSaved: SP["pluginLines"];
  depotsDoc: SP["depotsDoc"];
  setups: SP["setups"];
  junctionSetups: SP["junctionSetups"];
  simulations: SP["simulations"];
  setSimulations: SP["onSimulations"];
  tableFigures: SP["tableFigures"];
  costInfo: { currency?: string | null } | null;
  commentObjects: P<typeof CommentsPanel>["objects"];
  walkOpen: GP["walkOpen"];
  setWalkOpen: GP["setWalkOpen"];
  fetchPeople: GP["fetchPeople"];
  population: GP["population"];
  setPopulationVersion: GP["setPopulationVersion"];
  benefitsApiOfProject: GP["benefitsApi"];
  setAccessResult: GP["onAccess"];
  stack: LayerStack;
  chapters: StoryMap["chapters"];
  storyChapter: StoryMap["storyChapter"];
  setStoryPick: StoryMap["setStoryPick"];
  startStory: StoryMap["startStory"];
  saveChapters: StoryMap["saveChapters"];
  madeChapter: StoryMap["madeChapter"];
};

/**
 * The side panel of a project's map tabs: beside the map on a desktop, a sheet from the bottom on a phone. It has
 * the view switch of the tab open (Sim Lab, GIS, Create), the panels of Sim Lab, GIS and the story, the Create
 * tab's chooser or read-only note, and the slot where the map tools render their own panels. Renders only; all
 * state stays in the Workspace.
 */
export function SidePanel({
  tab,
  onTab,
  tabLabel,
  pluginTab,
  project,
  drawings,
  editable,
  commenter,
  map,
  panelShown,
  setPanelShown,
  sheetFull,
  setSheetFull,
  sheetPull,
  setPanel,
  sim,
  setSim,
  fullSim,
  gis,
  setGis,
  chosen,
  chosenPlugin,
  setBuild,
  showStreet,
  showRail,
  PLUGIN_TOOLS,
  results,
  fleet,
  usedRidership,
  networkTimetable,
  regions,
  benefitsDoc,
  preferences,
  railway,
  streetLines,
  pluginSaved,
  depotsDoc,
  setups,
  junctionSetups,
  simulations,
  setSimulations,
  tableFigures,
  costInfo,
  commentObjects,
  walkOpen,
  setWalkOpen,
  fetchPeople,
  population,
  setPopulationVersion,
  benefitsApiOfProject,
  setAccessResult,
  stack,
  chapters,
  storyChapter,
  setStoryPick,
  startStory,
  saveChapters,
  madeChapter,
}: SidePanelProps) {
  const { t } = useI18n();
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
  return (
    <aside
      id="side-panel"
      aria-label={panelLabel}
      data-tour="panel"
      data-sheet={sheetFull ? "full" : "half"}
      className={`${panelShown ? "flex" : "hidden"} fixed inset-x-0 bottom-0 z-50 ${sheetFull ? "top-14" : "h-[55dvh]"} flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white shadow-[0_-4px_20px_rgba(15,23,42,.18)] md:static md:z-auto md:flex md:h-auto md:shrink-0 md:rounded-none md:border-t-0 md:border-s md:shadow-none ${tab === "simulator" && sim === "journey" ? "md:w-96 lg:w-[26rem]" : "md:w-80 lg:w-96"}`}
    >
      {/* The sheet's top edge: pull it up or down, or use the buttons. */}
      <div
        className="flex shrink-0 touch-none items-center gap-1 p-1 md:hidden"
        data-testid="sheet-handle"
        onPointerDown={(e) => {
          if (e.target instanceof Element && e.target.closest("button")) return;
          sheetPull.current = { y: e.clientY };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerUp={(e) => {
          const from = sheetPull.current;
          sheetPull.current = null;
          if (!from) return;
          const dy = e.clientY - from.y;
          if (dy < -40) setSheetFull(true);
          else if (dy > 40) {
            if (sheetFull) setSheetFull(false);
            else setPanelShown(false);
          }
        }}
        onPointerCancel={() => (sheetPull.current = null)}
      >
        <button
          type="button"
          className="icon-btn"
          aria-label={sheetFull ? t("layout.sheet.shrink") : t("layout.sheet.grow")}
          aria-pressed={sheetFull}
          onClick={() => setSheetFull((v) => !v)}
        >
          <span className={sheetFull ? "" : "rotate-180"}>
            <ChevronDownIcon />
          </span>
        </button>
        <span className="mx-auto h-1.5 w-10 rounded-full bg-slate-300" aria-hidden="true" />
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
            pluginLines={pluginSaved}
            depotsDoc={depotsDoc}
            setups={setups}
            junctionSetups={junctionSetups}
            corridors={drawings.doc<SignalCorridorsDoc>("signal-corridors")?.corridors}
            simulations={simulations}
            onSimulations={setSimulations}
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
                <CommentsPanel objects={commentObjects} />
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
                map ? (title) => (madeChapter.current = chapterFrom(viewOf(map), stack, title)) : undefined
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
  );
}
