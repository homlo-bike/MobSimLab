// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ComponentProps, type ElementType, Suspense } from "react";
import type { ProjectsApi } from "../projects/api";
import type { RegionsDoc } from "../features/benefits/regions";
import type { DemandDoc } from "../features/demand/zones";
import { lazyNamed } from "../shell/lazy";
import type { Drawings } from "./useDrawings";
import type { TrafficCountsDoc } from "../features/traffic-counts/types";
import type { SignalCorridorsDoc } from "../features/signal-plan/types";

const DemandZoneEditor = lazyNamed(() => import("../features/demand/ZoneEditor"), "DemandZoneEditor");
const RegionEditor = lazyNamed(() => import("../features/benefits/RegionEditor"), "RegionEditor");
const StreetSetupEditor = lazyNamed(
  () => import("../features/street-setup/StreetSetupEditor"),
  "StreetSetupEditor",
);

/** The views of the GIS tab (population is part of Regions; map data is in Project preferences). */
export type GisView = "streets" | "regions" | "zones";

type P<C extends ElementType> = ComponentProps<C>;

export type GisToolsProps = {
  /** The open project, or null while it loads. */
  project: object | null;
  drawings: Drawings;
  api: ProjectsApi;
  projectId: string;
  gis: GisView;
  editable: boolean;
  map: P<typeof RegionEditor>["map"];
  panel: P<typeof RegionEditor>["panel"];
  regions: P<typeof RegionEditor>["regions"];
  /** The currency the regions' values are shown in. */
  regionCurrency: P<typeof RegionEditor>["currency"];
  networkTimetable: P<typeof DemandZoneEditor>["timetable"];
  preferences: P<typeof DemandZoneEditor>["preferences"];
  setups: P<typeof StreetSetupEditor>["setups"];
  changeSetups: P<typeof StreetSetupEditor>["onChange"];
  junctionSetups: P<typeof StreetSetupEditor>["junctions"];
  changeJunctions: P<typeof StreetSetupEditor>["onJunctionsChange"];
  delays: P<typeof StreetSetupEditor>["delays"];
  trafficSide: P<typeof StreetSetupEditor>["trafficSide"];
  savedStreet: P<typeof StreetSetupEditor>["streetLines"];
};

/**
 * Purpose: the map tools of the GIS tab, one per view: street setups, regions and demand zones. Each draws on the map and renders its settings into the side panel.
 * Inputs: the view shown, the map and panel, and the project's drawings and values the tools read.
 * Outputs: the tool of the view shown.
 * Side effects: the tools save their documents through `drawings`.
 */
export function GisTools({
  project,
  drawings,
  api,
  projectId,
  gis,
  editable,
  map,
  panel,
  regions,
  regionCurrency,
  networkTimetable,
  preferences,
  setups,
  changeSetups,
  junctionSetups,
  changeJunctions,
  delays,
  trafficSide,
  savedStreet,
}: GisToolsProps) {
  return (
    <>
      {project && drawings.loaded && gis === "regions" && (
        <Suspense fallback={null}>
          <RegionEditor
            map={map}
            panel={panel}
            regions={regions}
            onChange={(next) => drawings.set("regions", { regions: next } satisfies RegionsDoc)}
            editable={editable}
            currency={regionCurrency}
            area={editable && typeof api.area === "function" ? api.area(projectId) : null}
          />
        </Suspense>
      )}
      {project && drawings.loaded && gis === "zones" && (
        <Suspense fallback={null}>
          <DemandZoneEditor
            map={map}
            panel={panel}
            timetable={networkTimetable}
            preferences={preferences}
            doc={drawings.doc<DemandDoc>("demand")}
            onDoc={editable ? (d) => drawings.set("demand", d) : undefined}
          />
        </Suspense>
      )}
      {/* Kept on the map in every GIS view, so switching views does not draw the streets again. */}
      {project && drawings.loaded && (
        <Suspense fallback={null}>
          <StreetSetupEditor
            active={gis === "streets"}
            map={map}
            panel={panel}
            setups={setups}
            onChange={changeSetups}
            junctions={junctionSetups}
            onJunctionsChange={changeJunctions}
            editable={editable}
            delays={delays}
            trafficSide={trafficSide}
            streetLines={savedStreet}
            corridors={drawings.doc<SignalCorridorsDoc>("signal-corridors")?.corridors}
            onCorridorsChange={
              editable
                ? (corridors) => drawings.set("signal-corridors", { corridors } satisfies SignalCorridorsDoc)
                : undefined
            }
            counts={drawings.doc<TrafficCountsDoc>("traffic-counts") ?? undefined}
            onCountsChange={editable ? (doc) => drawings.set("traffic-counts", doc) : undefined}
            corridorLines={savedStreet as P<typeof StreetSetupEditor>["corridorLines"]}
            prefs={preferences?.values}
          />
        </Suspense>
      )}
    </>
  );
}
