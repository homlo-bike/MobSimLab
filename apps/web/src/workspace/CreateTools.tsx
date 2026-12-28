// SPDX-License-Identifier: AGPL-3.0-or-later
import { freeLineName } from "../features/street-lines/lineName";
import { type RunTimetableDoc, scenarioTimetable } from "../features/timetables/runTimetable";
import { DEFAULT_ID } from "../features/scenarios/model";
import { useScenariosState } from "../features/scenarios/useScenarios";
import type { TrafficSide } from "../features/street-setup/lanes";
import {
  type ComponentProps,
  type Dispatch,
  type ElementType,
  type SetStateAction,
  Suspense,
  useEffect,
  useMemo,
} from "react";
import { createPortal } from "react-dom";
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
import { ConsoleNotice } from "../shell/messageConsole";
import { calendarFrom } from "./calendar";
import {
  junctionTimingFrom,
  levelColorsFrom,
  paramNumber,
  type PreferencesDoc,
  trackHintFrom,
} from "./preferences";
import type { JunctionSetup } from "../features/street-setup/types";
import type { Drawings } from "./useDrawings";

const RailwayEditor = lazyNamed(() => import("../features/railways/RailwayEditor"), "RailwayEditor");
const loadStreetEditor = () => import("../features/street-lines/StreetLineEditor");
const StreetLineEditor = lazyNamed(loadStreetEditor, "StreetLineEditor");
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
  /** Cancel (Discard for a new line): puts the open line back as it opened and goes back to the list. */
  cancelStreet: () => void;
  /** Whether the open street line was new when it opened. */
  streetIsNew: boolean;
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
  cancelStreet,
  streetIsNew,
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
  // The scenario shown: the railway tool shows its latest Run's timetable.
  const scenarios = useScenariosState();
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
  const levelColors = useMemo(() => levelColorsFrom(preferences), [preferences]);
  const streetTool = project && drawings.loaded && editable && chosen === "street";
  // The line editor is a download of its own: fetched as soon as the street tool shows, so New line or a line
  // picked opens without waiting for it.
  useEffect(() => {
    if (streetTool) void loadStreetEditor().catch(() => undefined);
  }, [streetTool]);
  const newStreet = () => {
    switchStreet(savedStreet.length);
    if (chosen !== "street") setBuild("street");
  };
  // The street route tools on the map, the same with no line open, on the suggestions and on the depots; an open
  // line's editor shows its own (with Add stop and Add point).
  const streetPalette = (mode: "lines" | "suggest" | "depots" | "line" | "new") => (
    <ToolPalette
      map={map}
      mode={mode}
      onSelect={() => (chosen === "street" ? switchStreet(null) : setBuild("street"))}
      onNew={newStreet}
      {...(suggestStreet
        ? { onSuggest: () => (chosen === "street" ? openSuggest?.() : setBuild("street")) }
        : {})}
      onDepots={() => setBuild("depots")}
    />
  );
  return (
    <>
      {/* The next step once a street line is saved: its vehicles start and end the day in a depot. */}
      {streetTool && savedStreet.length > 0 && !depots?.length && (
        <ConsoleNotice
          id="create.nextDepot"
          kind="suggestion"
          source={t("create.street")}
          text={t("create.next.depot")}
          actions={[{ label: t("create.next.depotGo"), run: () => setBuild("depots"), primary: true }]}
        />
      )}
      {streetTool && editedStreet === null && (
        <>
          {streetPalette(suggestFirst ? "suggest" : "lines")}
          <StreetLinePicker
            map={map}
            panel={panel}
            lines={savedStreet}
            onPick={switchStreet}
            suggest={suggestStreet}
            suggesting={suggestFirst}
            onCloseSuggest={() => switchStreet(null)}
          />
        </>
      )}
      {streetTool && editedStreet !== null && (
        <Suspense
          fallback={
            <>
              {streetPalette(streetIsNew ? "new" : "line")}
              {panel &&
                createPortal(
                  <p role="status" className="p-4 text-sm text-slate-600">
                    {t("street.loading")}
                  </p>,
                  panel,
                )}
            </>
          }
        >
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
                name={savedStreet[editedStreet]?.name ?? ""}
                id={savedStreet[editedStreet]?.id}
                isNew={streetIsNew}
                onDone={() => switchStreet(null)}
                onCancel={cancelStreet}
                onDelete={() => deleteStreet(editedStreet)}
              />
            }
            onNewLine={newStreet}
            onSuggest={suggestStreet ? openSuggest : undefined}
            railTopology={railTopology}
            projectRules={streetRules}
            depots={depots}
            onOpenDepots={() => setBuild("depots")}
          />
        </Suspense>
      )}
      {project &&
        drawings.loaded &&
        editable &&
        chosen === "depots" &&
        // Depots are a street-route tool: the street palette stays on the map with Bus depot pressed.
        streetPalette("depots")}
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
            levelColors={levelColors}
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
            savedTimetable={scenarioTimetable(
              drawings.doc<RunTimetableDoc>("rail-timetable"),
              scenarios?.shown ?? DEFAULT_ID,
              scenarios?.base ?? DEFAULT_ID,
            )}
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
                ? { name: t("cable.lineN", { n: toolKeys.length + 1 }) }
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
