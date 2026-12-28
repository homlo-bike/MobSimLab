// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ComponentProps,
  type Dispatch,
  type ElementType,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../i18n/i18n";
import type { DemandWithDestinations } from "../features/accessibility/AccessibilityAnalysis";
import type { RegionsDoc } from "../features/benefits/regions";
import type { GtfsNetworkDoc } from "../features/gtfs/types";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import type { GisView } from "./GisTools";
import { focusWhenShown, populationAsked, populationShown } from "./linkFocus";
import type { PreferencesDoc } from "./preferences";
import type { Drawings } from "./useDrawings";

const WalkAnalysis = lazyNamed(() => import("../features/walk/WalkAnalysis"), "WalkAnalysis");
const AccessibilityAnalysis = lazyNamed(
  () => import("../features/accessibility/AccessibilityAnalysis"),
  "AccessibilityAnalysis",
);
const PopulationPanel = lazyNamed(() => import("../features/population/PopulationPanel"), "PopulationPanel");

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
  /** The project's population layers on the server. */
  population: P<typeof PopulationPanel>["api"];
  /** Counts up when the population layer the project uses changes. */
  setPopulationVersion: Dispatch<SetStateAction<number>>;
  /** The project's own lines, for access to opportunities. */
  networkTimetable: P<typeof AccessibilityAnalysis>["timetable"];
  /** The project's population for the zones' people (absent: the shared WorldPop data). */
  benefitsApi?: P<typeof AccessibilityAnalysis>["api"];
  /** Told each finished access result, for who gains in the appraisal. */
  onAccess?: P<typeof AccessibilityAnalysis>["onResult"];
};

/**
 * Purpose: what the GIS tab's side panel shows under the tool of the view: the Walk to a stop and Access to
 * opportunities analyses under Demand zones (folded away until asked for), and the population under Regions.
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
  population,
  setPopulationVersion,
  networkTimetable,
  benefitsApi,
  onAccess,
}: GisPanelProps) {
  const { t } = useI18n();
  // Access to opportunities, folded away until asked for like Walk to a stop.
  const [accessOpen, setAccessOpen] = useState(false);
  // "Open GIS › Population" in Suggest lines: the Population panel, under the regions, comes into view with focus.
  const populationBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (gis !== "regions" || !populationAsked()) return;
    const box = () => populationBox.current;
    // Its heading once the layers load; the panel's box when they never do (a load error).
    return focusWhenShown(
      () => {
        const heading = box()?.querySelector<HTMLElement>("h3");
        return heading ? { focus: heading, scroll: box() ?? heading } : null;
      },
      () => (box() ? { focus: box()! } : null),
      populationShown,
    );
  }, [gis]);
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
      {/* The population the project uses, its imports and layers, under the regions. */}
      {gis === "regions" && project && (
        <div ref={populationBox}>
          <LoadingScreen>
            <PopulationPanel
              map={map}
              api={population}
              editable={editable}
              onPrimaryChange={() => setPopulationVersion((n) => n + 1)}
            />
          </LoadingScreen>
        </div>
      )}
    </>
  );
}
