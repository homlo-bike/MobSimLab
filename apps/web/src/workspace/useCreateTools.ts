import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StreetLineInput } from "../features/journey-planner/network";
import type { Network } from "../features/railways/types";
import type { useScenarios } from "../features/scenarios/useScenarios";
import { newLineId, type SavedStreetLine, type StreetLinesDoc } from "../features/street-lines/saved";
import type { useI18n } from "../i18n/i18n";
import type { LineList as KitLineList } from "../kits/LinePicker";
import { newToolLineKey, type PluginLinesDoc, type SavedPluginLine, toolLineKeys } from "../kits/saved";
import type { LonLat, Pier } from "../kits/types";
import type { PluginTool } from "../plugins/registry";
import type { Project } from "../projects/api";
import { plansRail, plansStreet } from "../projects/plannedModes";

/** "street", "rail", "depots", or the id of a plugin tool (cable car, ferry…). */
export type Build = string;
/** The street line tool's list of lines, opened with "Suggest lines" (also in a project without lines). */
export const SUGGEST_LINES = -1;
const NO_MODES: string[] = [];

/**
 * Purpose: the Create tab's tools of an open project: the tool chosen (remembered in this browser), the street
 * line open in the street tool and its changes, and the line lists of the cable car and ferry tools.
 * Inputs: the project's id, the project once loaded, whether it was just created, its drawings (as the scenario
 * shows them), its saved street lines, railway and plugin lines, the plugin tools in use, the plugin lines of every
 * scenario and the texts.
 * Output: the tool chosen and what chooses one, the modes the project plans with which tools show, the street
 * line open with what opens, saves, deletes and adds lines, the line routed in the tool, and the plugin line
 * open with its line list.
 * Side effects: remembers the tool chosen in this browser; saves street lines and plugin lines; closes the
 * street line open when another project opens.
 */
export function useCreateTools({
  projectId,
  project,
  fresh,
  drawings,
  savedStreet,
  railway,
  pluginSaved,
  pluginTools,
  allPluginLines,
  t,
}: {
  projectId: string;
  project: Project | null;
  fresh: boolean;
  drawings: ReturnType<typeof useScenarios>["drawings"];
  savedStreet: SavedStreetLine[];
  railway: Network | null;
  pluginSaved: Record<string, SavedPluginLine>;
  pluginTools: PluginTool[];
  /** The plugin lines of every scenario by key, so a new line never takes the key of one not shown. */
  allPluginLines: Record<string, unknown>;
  t: ReturnType<typeof useI18n>["t"];
}) {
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
  useEffect(() => {
    setLine(null);
    setStreetIndex(null);
  }, [projectId]);
  // Every saved cable car and ferry line, of plugins that are on or off.
  const savedTools = () => drawings.doc<PluginLinesDoc>("plugin-lines")?.tools ?? {};
  const savePluginLine = (id: string, saved: SavedPluginLine) =>
    drawings.set("plugin-lines", { tools: { ...savedTools(), [id]: saved } } satisfies PluginLinesDoc);
  const deletePluginLine = (id: string) => {
    const tools = { ...savedTools() };
    delete tools[id];
    drawings.set("plugin-lines", { tools } satisfies PluginLinesDoc);
  };
  // The line of each water route tool open in the editor (ferry: several lines per project), by tool id.
  const [pluginLinePick, setPluginLinePick] = useState<Record<string, string>>({});
  // No line is open until one is picked or Create line is pressed, so its settings only show for it.
  const editedStreet: number | null =
    streetIndex === SUGGEST_LINES || streetIndex === null ? null : Math.min(streetIndex, savedStreet.length);
  // The line as it was when it opened (null: a new line), so Cancel can put it back or Discard remove it.
  const [streetBefore, setStreetBefore] = useState<SavedStreetLine | null>(null);
  const switchStreet = (i: number | null) => {
    // Opened again while open (its comment clicked): the line keeps the starting point Cancel goes back to.
    if (i === null || i !== editedStreet)
      setStreetBefore(i !== null && i >= 0 ? (savedStreet[i] ?? null) : null);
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
  // Lines accepted from "Suggest lines" join the project's lines; the list stays open on the suggestions.
  const addStreetLines = (added: SavedStreetLine[]) =>
    drawings.set("street-lines", { lines: [...savedStreet, ...added] } satisfies StreetLinesDoc);
  const deleteStreet = (i: number) => {
    drawings.set("street-lines", { lines: savedStreet.filter((_, k) => k !== i) } satisfies StreetLinesDoc);
    switchStreet(null);
  };
  // Back to the list undoing what was changed in the open line: a line that was new is removed (if it was saved at
  // all), any other is put back as it opened. Nothing changed: nothing is saved.
  const cancelStreet = () => {
    if (editedStreet === null) return;
    const was = streetBefore;
    const now = savedStreet[editedStreet];
    if (was === null) {
      if (now)
        drawings.set("street-lines", {
          lines: savedStreet.filter((_, k) => k !== editedStreet),
        } satisfies StreetLinesDoc);
    } else if (JSON.stringify(now) !== JSON.stringify(was)) {
      drawings.set("street-lines", {
        lines: savedStreet.map((l, k) => (k === editedStreet ? was : l)),
      } satisfies StreetLinesDoc);
    }
    switchStreet(null);
  };
  const otherStreet = useMemo(
    () => savedStreet.filter((_, i) => i !== editedStreet),
    [savedStreet, editedStreet],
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
  const chosenPlugin = pluginTools.find((x) => x.id === chosen) ?? null;
  // Line tools (ferry, cable car) have a line list: the keys of the tool's lines, and the one open
  // (the first by default, or a new one not saved yet).
  const lineTool = chosenPlugin && chosenPlugin.kit !== "service-zone" ? chosenPlugin : null;
  const toolKeys = lineTool ? toolLineKeys(pluginSaved, lineTool.id) : [];
  const picked = lineTool ? pluginLinePick[lineTool.id] : undefined;
  const lineKey = lineTool
    ? picked && (toolKeys.includes(picked) || !(picked in allPluginLines))
      ? picked
      : (toolKeys[0] ?? newToolLineKey(allPluginLines, lineTool.id))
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
    onNewLine: () => setPluginLinePick((p) => ({ ...p, [tool.id]: newToolLineKey(allPluginLines, tool.id) })),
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
  return {
    setBuild,
    line,
    setLine,
    streetIndex,
    streetSwitch,
    framePick,
    setFramePick,
    editedStreet,
    switchStreet,
    saveStreet,
    setStopBuild,
    lastStreetLine,
    addStreetLines,
    deleteStreet,
    cancelStreet,
    // Whether the open line was new when it opened (Cancel then discards it).
    streetIsNew: editedStreet !== null && streetBefore === null,
    otherStreet,
    savePluginLine,
    planned,
    showStreet,
    showRail,
    chosen,
    chosenPlugin,
    lineKey,
    toolKeys,
    lineList,
  };
}
