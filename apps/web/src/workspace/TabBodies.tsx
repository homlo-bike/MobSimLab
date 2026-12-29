// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ComponentProps, type ElementType, type ReactNode, Suspense } from "react";
import { AgentChatSharing } from "../features/agent-chat/AgentChatPanel";
import { MapDataPanel } from "../features/geodata/MapDataPanel";
import type { Network } from "../features/railways/types";
import type { SchematicDoc } from "../features/schematic/Schematic";
import type { CostsDoc } from "../features/costs/CostTables";
import { setDataProject, setTerrainImports } from "../geodata/projectData";
import { useI18n } from "../i18n/i18n";
import { PluginFrame } from "../plugins/code/PluginFrame";
import type { Project } from "../projects/api";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import type { Tab } from "../shell/route";
import type { PreferencesDoc } from "./preferences";
import type { Drawings } from "./useDrawings";

// Downloaded when first opened, so opening a project fetches only the tab shown.
const Schematic = lazyNamed(() => import("../features/schematic/Schematic"), "Schematic");
const MapExports = lazyNamed(() => import("../features/schematic/MapExports"), "MapExports");
const TrackImport = lazyNamed(() => import("../features/railways/TrackImport"), "TrackImport");
const ProjectPreferences = lazyNamed(() => import("./ProjectPreferences"), "ProjectPreferences");

type P<C extends ElementType> = ComponentProps<C>;
type PP = P<typeof ProjectPreferences>;
type SC = P<typeof Schematic>;

const NO_DEPOTS: NonNullable<PP["depots"]> = [];

/** What the tabs without a map show: the project's state, worked out by the Workspace. */
export type TabBodiesProps = {
  /** Whether the tab open shows the map; these bodies show only on the tabs without one. */
  onMap: boolean;
  tab: Tab;
  onTab: (tab: Tab) => void;
  project: Project | null;
  setProject: PP["onSaved"];
  projectId: string;
  api: PP["api"];
  editable: boolean;
  /** On a phone, which has no Create tab. */
  phone: boolean;
  drawings: Drawings;
  preferences: PreferencesDoc | null;
  currencyState: PP["currency"];
  fleet: NonNullable<PP["fleet"]>;
  depotsDoc: { depots?: PP["depots"] } | null;
  placeCountry: PP["country"];
  climateAt: PP["place"];
  climateLines: PP["climateLines"];
  /** The calculated results are out of date. */
  resultsStale: boolean;
  agentChat: P<typeof AgentChatSharing>["chat"] | null;
  geodata: P<typeof MapDataPanel>["api"];
  railway: Network | null;
  /** The railway as last calculated, and whether it has been read. */
  calculated: { ready: boolean; pending: boolean; doc: SC["detailsRailway"] };
  /** The note while the railway is not calculated, is out of date or is being calculated. */
  railwayNotice: ReactNode;
  streetLines: SC["streetLines"];
  pluginLineList: SC["pluginLines"];
  pluginSaved: SC["pluginTools"];
  /** The plugin tab open, if one is. */
  pluginTab: (P<typeof PluginFrame>["tab"] & { plugin: string }) | null;
  activePlugins: P<typeof PluginFrame>["plugin"][];
  networkTimetable: P<typeof PluginFrame>["data"]["timetable"];
};

/**
 * The bodies of a project's tabs without a map, other than Tables (TablesTab.tsx): Project preferences, the
 * Schematic and a plugin's own tab. Renders only; all state stays in the Workspace.
 */
export function TabBodies({
  onMap,
  tab,
  onTab,
  project,
  setProject,
  projectId,
  api,
  editable,
  phone,
  drawings,
  preferences,
  currencyState,
  fleet,
  depotsDoc,
  placeCountry,
  climateAt,
  climateLines,
  resultsStale,
  agentChat,
  geodata,
  railway,
  calculated,
  railwayNotice,
  streetLines,
  pluginLineList,
  pluginSaved,
  pluginTab,
  activePlugins,
  networkTimetable,
}: TabBodiesProps) {
  const { t } = useI18n();
  return (
    <>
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
              costs={drawings.loaded ? drawings.doc<CostsDoc>("costs") : null}
              onCosts={drawings.loaded && editable ? (d) => drawings.set("costs", d) : undefined}
              fleet={drawings.loaded ? fleet : null}
              onFleet={drawings.loaded ? (d) => drawings.set("fleet", d) : undefined}
              depots={depotsDoc?.depots ?? NO_DEPOTS}
              country={placeCountry}
              place={climateAt}
              climateLines={climateLines}
              onTab={onTab}
              stale={resultsStale}
              onOpenSimLab={editable ? () => onTab("simulator") : null}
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
                  onCreate={editable && !phone ? () => onTab("create") : undefined}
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
    </>
  );
}
