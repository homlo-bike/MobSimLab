// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LinePaths } from "../features/railways/linePaths";
import type { ComponentProps, Dispatch, ElementType, SetStateAction } from "react";
import { useI18n } from "../i18n/i18n";
import { noiseCalculationIn } from "../features/noise/plugin";
import type { DepotsDoc } from "../features/depots/types";
import type { ScenariosDoc } from "../features/tables/scenarioModel";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import type { GisView } from "./GisTools";
import type { PreferencesDoc } from "./preferences";
import type { Drawings } from "./useDrawings";

const WalkAnalysis = lazyNamed(() => import("../features/walk/WalkAnalysis"), "WalkAnalysis");
const NoiseMap = lazyNamed(() => import("../features/noise/NoiseMap"), "NoiseMap");
const GisExport = lazyNamed(() => import("../features/gis-export/GisExport"), "GisExport");

type P<C extends ElementType> = ComponentProps<C>;

export type GisPanelProps = {
  /** The open project, or null while it loads. */
  project: object | null;
  drawings: Drawings;
  gis: GisView;
  editable: boolean;
  /** Whether the Walk to a stop analysis is unfolded; kept by the Workspace across views. */
  walkOpen: boolean;
  setWalkOpen: Dispatch<SetStateAction<boolean>>;
  map: P<typeof WalkAnalysis>["map"];
  fetchPeople: P<typeof WalkAnalysis>["fetchPeople"];
  streetLines: P<typeof WalkAnalysis>["streetLines"];
  railway: P<typeof WalkAnalysis>["railway"];
  preferences: PreferencesDoc | null;
  junctionSetups: P<typeof WalkAnalysis>["junctions"];
  results: P<typeof WalkAnalysis>["results"];
  pluginSaved: P<typeof NoiseMap>["pluginLines"];
  roadRuns: P<typeof NoiseMap>["roadRuns"];
};

/**
 * Purpose: what the GIS tab's side panel shows under the tool of the view: the Walk to a stop analysis under
 * Demand zones (folded away until asked for) and the noise map under Map data.
 * Inputs: the view shown, the map, and the project's drawings and values the analyses read.
 * Outputs: the analyses of the view shown.
 * Side effects: the analyses save their results through `results`.
 */
export function GisPanel({
  project,
  drawings,
  gis,
  editable,
  walkOpen,
  setWalkOpen,
  map,
  fetchPeople,
  streetLines,
  railway,
  preferences,
  junctionSetups,
  results,
  pluginSaved,
  roadRuns,
}: GisPanelProps) {
  const { t } = useI18n();
  return (
    <>
      {/* Walk to a stop is a demand analysis: it shows under Demand zones only. */}
      {gis === "zones" && project && drawings.loaded && (
        <div className="border-t border-slate-200 px-4 py-5 md:px-5">
          {/* Folded away until asked for, so the zones' own settings come first. */}
          <button
            type="button"
            aria-expanded={walkOpen}
            className="flex w-full items-center justify-between gap-2 text-start text-xs font-semibold tracking-wider text-slate-500 uppercase"
            onClick={() => setWalkOpen((o) => !o)}
          >
            {t("walk.title")}
            <span aria-hidden="true">{walkOpen ? "▾" : "▸"}</span>
          </button>
        </div>
      )}
      {gis === "zones" && project && drawings.loaded && walkOpen && (
        <div className="px-4 pb-5 md:px-5">
          <LoadingScreen>
            <WalkAnalysis
              map={map}
              fetchPeople={fetchPeople}
              streetLines={streetLines}
              railway={railway}
              preferences={preferences?.values}
              junctions={junctionSetups}
              results={results}
              canSave={editable}
            />
          </LoadingScreen>
        </div>
      )}
      {/* The noise map is map data: it shows under Map data only. */}
      {gis === "data" && project && drawings.loaded && noiseCalculationIn("gis") && (
        <div className="border-t border-slate-200 px-4 py-5 md:px-5">
          <LoadingScreen>
            <NoiseMap
              map={map}
              fetchPeople={fetchPeople}
              streetLines={streetLines}
              railway={railway}
              pluginLines={pluginSaved}
              preferences={preferences?.values}
              scenarios={drawings.doc<ScenariosDoc>("scenarios")}
              roadRuns={roadRuns}
              results={results}
              canSave={editable}
            />
          </LoadingScreen>
        </div>
      )}
      {/* The network as GIS files is map data too. */}
      {gis === "data" && project && drawings.loaded && (
        <div className="border-t border-slate-200 px-4 py-5 md:px-5">
          <LoadingScreen>
            <GisExport
              projectName={(project as { name?: string }).name ?? ""}
              streetLines={streetLines}
              railway={railway}
              railPaths={drawings.doc<{ line_paths?: LinePaths }>("rail-timetable")?.line_paths ?? null}
              depots={drawings.doc<DepotsDoc>("depots")}
            />
          </LoadingScreen>
        </div>
      )}
    </>
  );
}
