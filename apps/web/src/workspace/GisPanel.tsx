// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LinePaths } from "../features/railways/linePaths";
import { type ComponentProps, type Dispatch, type ElementType, type SetStateAction, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { noiseCalculationIn } from "../features/noise/plugin";
import type { DepotsDoc } from "../features/depots/types";
import type { ScenariosDoc } from "../features/tables/scenarioModel";
import type { DemandWithDestinations } from "../features/accessibility/AccessibilityAnalysis";
import type { RegionsDoc } from "../features/benefits/regions";
import type { GtfsNetworkDoc } from "../features/gtfs/types";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import type { GisView } from "./GisTools";
import type { PreferencesDoc } from "./preferences";
import type { Drawings } from "./useDrawings";

const WalkAnalysis = lazyNamed(() => import("../features/walk/WalkAnalysis"), "WalkAnalysis");
const NoiseMap = lazyNamed(() => import("../features/noise/NoiseMap"), "NoiseMap");
const AccessibilityAnalysis = lazyNamed(
  () => import("../features/accessibility/AccessibilityAnalysis"),
  "AccessibilityAnalysis",
);
const ZoneBenefitMap = lazyNamed(() => import("../features/appraisal/ZoneBenefitMap"), "ZoneBenefitMap");
const GisExport = lazyNamed(() => import("../features/gis-export/GisExport"), "GisExport");

type P<C extends ElementType> = ComponentProps<C>;

const NO_FEEDS: GtfsNetworkDoc["feeds"] = [];
const NO_REGIONS: RegionsDoc["regions"] = [];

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
  /** The project's own lines, for access to opportunities. */
  networkTimetable: P<typeof AccessibilityAnalysis>["timetable"];
  /** The project's population for the zones' people (absent: the shared WorldPop data). */
  benefitsApi?: P<typeof AccessibilityAnalysis>["api"];
  /** Told each finished access result, for who gains in the appraisal. */
  onAccess?: P<typeof AccessibilityAnalysis>["onResult"];
  /** The last access result, for the gains on the map of where the benefits land (#315). */
  accessResult?: P<typeof ZoneBenefitMap>["access"];
  /** What the appraisal last handed over for that map (null until it has run with a demand run's zones). */
  zoneMap?: P<typeof ZoneBenefitMap>["input"];
};

/**
 * Purpose: what the GIS tab's side panel shows under the tool of the view: the Walk to a stop and Access to
 * opportunities analyses under Demand zones (folded away until asked for) and the noise map under Map data.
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
  networkTimetable,
  benefitsApi,
  onAccess,
  accessResult = null,
  zoneMap = null,
}: GisPanelProps) {
  const { t } = useI18n();
  // Access to opportunities, folded away until asked for like Walk to a stop.
  const [accessOpen, setAccessOpen] = useState(false);
  // Where the benefits land (#315), folded away likewise.
  const [benefitOpen, setBenefitOpen] = useState(false);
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
      {gis === "zones" && project && drawings.loaded && (
        <div className="border-t border-slate-200 px-4 py-5 md:px-5">
          <button
            type="button"
            aria-expanded={accessOpen}
            className="flex w-full items-center justify-between gap-2 text-start text-xs font-semibold tracking-wider text-slate-500 uppercase"
            onClick={() => setAccessOpen((o) => !o)}
          >
            {t("acc.title")}
            <span aria-hidden="true">{accessOpen ? "▾" : "▸"}</span>
          </button>
        </div>
      )}
      {gis === "zones" && project && drawings.loaded && accessOpen && (
        <div className="px-4 pb-5 md:px-5">
          <LoadingScreen>
            <AccessibilityAnalysis
              map={map}
              timetable={networkTimetable}
              gtfsFeeds={drawings.doc<GtfsNetworkDoc>("gtfs-network")?.feeds ?? NO_FEEDS}
              preferences={preferences}
              doc={drawings.doc<DemandWithDestinations>("demand")}
              onDoc={editable ? (d) => drawings.set("demand", d) : undefined}
              regions={drawings.doc<RegionsDoc>("regions")?.regions ?? NO_REGIONS}
              country={drawings.doc<{ country?: string | null }>("costs")?.country ?? null}
              api={benefitsApi}
              onResult={onAccess}
            />
          </LoadingScreen>
        </div>
      )}
      {gis === "zones" && project && drawings.loaded && (
        <div className="border-t border-slate-200 px-4 py-5 md:px-5">
          <button
            type="button"
            aria-expanded={benefitOpen}
            className="flex w-full items-center justify-between gap-2 text-start text-xs font-semibold tracking-wider text-slate-500 uppercase"
            onClick={() => setBenefitOpen((o) => !o)}
          >
            {t("zmap.title")}
            <span aria-hidden="true">{benefitOpen ? "▾" : "▸"}</span>
          </button>
        </div>
      )}
      {gis === "zones" && project && drawings.loaded && benefitOpen && (
        <div className="px-4 pb-5 md:px-5">
          <LoadingScreen>
            <ZoneBenefitMap
              map={map}
              input={zoneMap}
              access={accessResult}
              timetable={networkTimetable}
              preferences={preferences}
              doc={drawings.doc<DemandWithDestinations>("demand")}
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
