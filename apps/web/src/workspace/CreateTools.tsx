// SPDX-License-Identifier: AGPL-3.0-or-later
import { CloseIcon, CreateLineIcon, SuggestIcon } from "../shell/icons";
import { freeLineName } from "../features/street-lines/lineName";
import type { TrafficSide } from "../features/street-setup/lanes";
import {
  type ComponentProps,
  type Dispatch,
  type ElementType,
  type SetStateAction,
  Suspense,
  useMemo,
} from "react";
import { useI18n } from "../i18n/i18n";
import { LineList } from "../features/street-lines/LineList";
import { StreetLinePicker } from "../features/street-lines/StreetLinePicker";
import { ToolPalette } from "../features/street-lines/ToolPalette";
import { nextLineColor, withLineColors } from "../features/street-lines/saved";
import type { SavedPluginLine } from "../kits/saved";
import type { SpanDoc } from "../kits/SpanLineEditor";
import type { LineList as KitLineList } from "../kits/LinePicker";
import type { WaterDoc } from "../kits/WaterRouteEditor";
import { lazyNamed } from "../shell/lazy";
import { calendarFrom } from "./calendar";
import { junctionTimingFrom, paramNumber, type PreferencesDoc, trackHintFrom } from "./preferences";
import type { JunctionSetup } from "../features/street-setup/types";
import type { Drawings } from "./useDrawings";
import { MapToolButton, MapToolGroup } from "../map/MapTools";

const RailwayEditor = lazyNamed(() => import("../features/railways/RailwayEditor"), "RailwayEditor");
const StreetLineEditor = lazyNamed(
  () => import("../features/street-lines/StreetLineEditor"),
  "StreetLineEditor",
);
const SpanLineEditor = lazyNamed(() => import("../kits/SpanLineEditor"), "SpanLineEditor");
const WaterRouteEditor = lazyNamed(() => import("../kits/WaterRouteEditor"), "WaterRouteEditor");
const ZoneEditor = lazyNamed(() => import("../kits/ZoneEditor"), "ZoneEditor");
const DepotEditor = lazyNamed(() => import("../features/depots/DepotEditor"), "DepotEditor");

type PluginTool = P<typeof SpanLineEditor>["tool"];

type P<C extends ElementType> = ComponentProps<C>;

export type CreateToolsProps = {
  /** The open project, or null while it loads. */
  project: object | null;
  drawings: Drawings;
  projectId: string;
  editable: boolean;
  /** The tool chosen: street, depots, rail or a plugin tool's id. */
  chosen: string | null;
  chosenPlugin: PluginTool | null;
  setBuild: (build: string) => void;
  map: P<typeof StreetLineEditor>["map"];
  panel: P<typeof StreetLinePicker>["panel"];
  preferences: PreferencesDoc | null;
  setups: NonNullable<P<typeof StreetLineEditor>["streetSetups"]>;
  delays: P<typeof StreetLineEditor>["delays"];
  streetRules: NonNullable<P<typeof StreetLineEditor>["projectRules"]> & {
    traffic_side: TrafficSide;
  };
  savedStreet: P<typeof StreetLinePicker>["lines"];
  /** "Suggest lines" in the street line tool; absent, it is not offered. */
  suggestStreet?: P<typeof StreetLinePicker>["suggest"];
  /** The list of lines was opened from "Suggest lines" (also in a project without lines). */
  suggestFirst?: boolean;
  /** Show the list of lines with "Suggest lines" open. */
  openSuggest?: () => void;
  /** The street line being edited, or null while the list of lines shows. */
  editedStreet: number | null;
  /** Counts up when another street line is opened, so its editor starts anew. */
  streetSwitch: number;
  /** Whether the street line opening now brings the map onto it (the planner picked it). */
  frameStreet: boolean;
  onStreetFramed: () => void;
  switchStreet: (i: number | null) => void;
  setLine: P<typeof StreetLineEditor>["onLineChange"];
  saveStreet: P<typeof StreetLineEditor>["onSave"];
  deleteStreet: (i: number) => void;
  otherStreet: P<typeof StreetLineEditor>["otherLines"];
  railTopology: P<typeof StreetLineEditor>["railTopology"];
  setRailTopology: P<typeof RailwayEditor>["onTopologyChange"];
  depotsDoc: P<typeof DepotEditor>["doc"] | undefined;
  depots: P<typeof StreetLineEditor>["depots"];
  /** The depot step's "Auto" depot for the street line being edited (its index among the saved lines). */
  pickDepot?: (
    line: Parameters<NonNullable<P<typeof StreetLineEditor>["pickDepot"]>>[0],
    index: number,
  ) => Promise<string | null>;
  designValues: P<typeof RailwayEditor>["designValues"];
  designTexts: P<typeof RailwayEditor>["designTexts"];
  switchChoice: P<typeof RailwayEditor>["switchChoice"];
  existingRailways: P<typeof RailwayEditor>["existingRailways"];
  area: P<typeof RailwayEditor>["area"];
  onOpenArea: P<typeof RailwayEditor>["onOpenArea"];
  railway: P<typeof RailwayEditor>["initial"];
  /** The plugin line being edited. */
  lineKey: string | null;
  /** The keys of the chosen plugin tool's lines. */
  toolKeys: readonly string[];
  pluginSaved: Record<string, SavedPluginLine | undefined>;
  savePluginLine: (id: string, saved: SavedPluginLine) => void;
  lineList: (tool: PluginTool, key: string) => KitLineList;
  setDemandZones: Dispatch<
    SetStateAction<Record<string, Parameters<NonNullable<P<typeof ZoneEditor>["onZoneChange"]>>[0]>>
  >;
};

/**
 * Purpose: the map tools of the Create tab: the lanes backdrop, and the tool chosen: the street line picker
 * and editor, the depot editor, the railway editor, or a plugin's line or zone editor. Each draws on the map
 * and renders its settings into the side panel.
 * Inputs: the tool chosen, the map and panel, and the project's drawings and values the tools read.
 * Outputs: the backdrop and the chosen tool.
 * Side effects: the tools save what is drawn through `drawings` and the callbacks given.
 */
const NO_JUNCTIONS: JunctionSetup[] = [];

export function CreateTools({
  project,
  drawings,
  projectId,
  editable,
  chosen,
  chosenPlugin,
  setBuild,
  map,
  panel,
  preferences,
  setups,
  delays,
  streetRules,
  savedStreet,
  suggestStreet,
  suggestFirst,
  openSuggest,
  editedStreet,
  streetSwitch,
  frameStreet,
  onStreetFramed,
  switchStreet,
  setLine,
  saveStreet,
  deleteStreet,
  otherStreet,
  pickDepot,
  railTopology,
  setRailTopology,
  depotsDoc,
  depots,
  designValues,
  designTexts,
  switchChoice,
  existingRailways,
  area,
  onOpenArea,
  railway,
  lineKey,
  toolKeys,
  pluginSaved,
  savePluginLine,
  lineList,
  setDemandZones,
}: CreateToolsProps) {
  const { t } = useI18n();
  // Stops of the street lines and plugin lines: a railway station beside one is an interchange (map/stopRules).
  const otherStops = useMemo(() => {
    const out: [number, number][] = [];
    for (const l of savedStreet) for (const p of l.view.points) if (p.kind !== "via") out.push(p.lonlat);
    for (const saved of Object.values(pluginSaved))
      for (const s of saved?.line?.stops ?? []) out.push(s.lonlat);
    return out;
  }, [savedStreet, pluginSaved]);
  // Junction setups of the GIS tab and the waits at junctions: the street line tool adds them to running times.
  const junctions = drawings.doc<JunctionSetup[]>("junction-setups") ?? NO_JUNCTIONS;
  const junctionTiming = useMemo(() => junctionTimingFrom(preferences), [preferences]);
  return (
    <>
      {project && drawings.loaded && editable && chosen === "street" && editedStreet === null && (
        <StreetLinePicker
          map={map}
          panel={panel}
          lines={savedStreet}
          onPick={switchStreet}
          suggest={suggestStreet}
          suggesting={suggestFirst}
          onCloseSuggest={() => switchStreet(null)}
        />
      )}
      {project && drawings.loaded && editable && (chosen === "street" || chosen === "depots") && (
        // Create line opens a new line with its tools under it, and becomes ✕ to close it; Suggest lines opens
        // the suggestions in the side panel.
        <MapToolGroup map={map} label={t("create.street")} order={10}>
          <MapToolButton
            label={
              editedStreet !== null || chosen === "depots"
                ? t("layout.street.close")
                : t("layout.street.create")
            }
            icon={
              editedStreet !== null || chosen === "depots" ? (
                <CloseIcon size={17} />
              ) : (
                <CreateLineIcon size={17} />
              )
            }
            pressed={editedStreet !== null || chosen === "depots"}
            testId="street-create"
            onClick={() =>
              chosen === "depots"
                ? setBuild("street")
                : editedStreet !== null
                  ? switchStreet(null)
                  : switchStreet(savedStreet.length)
            }
          />
          {suggestStreet && openSuggest && (
            <MapToolButton
              label={t("suggest.open")}
              icon={<SuggestIcon size={17} />}
              pressed={Boolean(suggestFirst)}
              testId="street-suggest"
              onClick={() => (suggestFirst ? switchStreet(null) : openSuggest())}
            />
          )}
        </MapToolGroup>
      )}
      {project && drawings.loaded && editable && chosen === "street" && editedStreet !== null && (
        <Suspense fallback={null}>
          <StreetLineEditor
            key={`${projectId}-${drawings.generation("street-lines")}-${streetSwitch}`}
            map={map}
            panel={panel}
            onLineChange={setLine}
            streetSetups={setups}
            delays={delays}
            defaultAreas={paramNumber("street.stop_loading_areas", preferences?.values)}
            junctions={junctions}
            junctionTiming={junctionTiming}
            prefs={preferences?.values}
            initial={savedStreet[editedStreet] ?? null}
            frame={frameStreet}
            onFramed={onStreetFramed}
            onSave={saveStreet}
            defaultName={freeLineName(
              (n) => t("street.lineN", { n }),
              editedStreet + 1,
              savedStreet.filter((_, i) => i !== editedStreet).map((l) => l.name),
            )}
            defaultColor={
              withLineColors(savedStreet)[editedStreet]?.color ??
              nextLineColor(savedStreet.map((l) => l.color))
            }
            otherLines={otherStreet}
            pickDepot={pickDepot ? (l) => pickDepot(l, editedStreet) : undefined}
            onPickLine={(id) => {
              const i = savedStreet.findIndex((l) => l.id === id);
              if (i >= 0) switchStreet(i);
            }}
            lineList={
              <LineList
                names={savedStreet.map((l) => l.name)}
                ids={savedStreet.map((l) => l.id)}
                current={editedStreet}
                onSelect={switchStreet}
                onDelete={deleteStreet}
              />
            }
            railTopology={railTopology}
            projectRules={streetRules}
            depots={depots}
            onOpenDepots={() => setBuild("depots")}
          />
        </Suspense>
      )}
      {project && drawings.loaded && editable && chosen === "depots" && (
        // Depots are a street-route tool: the street palette stays on the map with Bus depot pressed, and
        // any other tool goes back to the street lines.
        <ToolPalette
          map={map}
          tool="depot"
          onTool={(x) => {
            if (x !== "depot") setBuild("street");
          }}
        />
      )}
      {project && drawings.loaded && editable && chosen === "depots" && (
        <Suspense fallback={null}>
          <DepotEditor
            key={`${projectId}-${drawings.generation("depots")}`}
            map={map}
            panel={panel}
            doc={depotsDoc ?? null}
            onDoc={(d) => drawings.set("depots", d)}
            lines={savedStreet}
            prefs={preferences?.values}
          />
        </Suspense>
      )}
      {project && drawings.loaded && editable && chosen === "rail" && (
        <Suspense fallback={null}>
          <RailwayEditor
            key={`${projectId}-${drawings.generation("railway")}`}
            map={map}
            panel={panel}
            optsKey={`msl.rail.new.${projectId}`}
            streetSetups={setups}
            delays={delays}
            designValues={designValues}
            designTexts={designTexts}
            prefValues={preferences?.values}
            calendar={calendarFrom(preferences)}
            switchChoice={switchChoice}
            trackHint={trackHintFrom(preferences)}
            stationGroupingM={paramNumber("analysis.station_grouping_m", preferences?.values)}
            otherStops={otherStops}
            existingRailways={existingRailways}
            area={area}
            onOpenArea={onOpenArea}
            initial={railway}
            // Switching tabs or tools keeps the map where it is.
            frame={false}
            onDocChange={(d) => drawings.set("railway", d)}
            onTopologyChange={setRailTopology}
            onPublish={(tt, paths) =>
              tt && drawings.set("rail-timetable", paths ? { ...tt, line_paths: paths } : tt)
            }
            onBusy={(b) => drawings.hold("railway", b)}
          />
        </Suspense>
      )}
      {project && drawings.loaded && editable && chosenPlugin?.kit === "straight-spans" && (
        <Suspense fallback={null}>
          <SpanLineEditor
            key={`${projectId}-${lineKey}-${drawings.generation("plugin-lines")}`}
            map={map}
            panel={panel}
            tool={chosenPlugin}
            storageKey={`mobsimlab:${lineKey}:${projectId}`}
            initial={
              (pluginSaved[lineKey!]?.doc as Partial<SpanDoc> | undefined) ??
              (lineKey !== chosenPlugin.id
                ? { name: t("ferry.lineN", { n: toolKeys.length + 1 }) }
                : undefined)
            }
            onSave={(x) => savePluginLine(lineKey!, x)}
            preferences={preferences?.values}
            {...lineList(chosenPlugin, lineKey!)}
          />
        </Suspense>
      )}
      {project && editable && chosenPlugin?.kit === "service-zone" && (
        <Suspense fallback={null}>
          <ZoneEditor
            key={`${projectId}-${chosenPlugin.id}`}
            map={map}
            panel={panel}
            tool={chosenPlugin}
            storageKey={`mobsimlab:${chosenPlugin.id}:${projectId}`}
            onZoneChange={(z) => setDemandZones((p) => ({ ...p, [chosenPlugin.id]: z }))}
            preferences={preferences?.values}
          />
        </Suspense>
      )}
      {project && drawings.loaded && editable && chosenPlugin?.kit === "water-route" && (
        <Suspense fallback={null}>
          <WaterRouteEditor
            key={`${projectId}-${lineKey}-${drawings.generation("plugin-lines")}`}
            map={map}
            panel={panel}
            tool={chosenPlugin}
            storageKey={`mobsimlab:${lineKey}:${projectId}`}
            initial={
              (pluginSaved[lineKey!]?.doc as Partial<WaterDoc> | undefined) ??
              (lineKey !== chosenPlugin.id
                ? { name: t("ferry.lineN", { n: toolKeys.length + 1 }) }
                : undefined)
            }
            onSave={(x) => savePluginLine(lineKey!, x)}
            preferences={preferences?.values}
            {...lineList(chosenPlugin, lineKey!)}
          />
        </Suspense>
      )}
    </>
  );
}
