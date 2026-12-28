import { useMemo } from "react";
import { paramValue as benefitParam } from "../features/benefits/params";
import { projectTimetable } from "../features/benefits/timetable";
import { periodWindows, transitOf } from "../features/demand/bundle";
import { type DemandRidership, lineDepartures, withFrequency } from "../features/demand/ridership";
import type { PluginLineInput } from "../features/journey-planner/network";
import type { Timetable } from "../features/journey-planner/types";
import type { Network } from "../features/railways/types";
import { schematicNetwork } from "../features/schematic/lines";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import { lineToolId, pluginLineOf, type PluginLinesDoc, type SavedPluginLine } from "../kits/saved";
import type { DemandZone } from "../kits/ZoneEditor";
import type { PreferencesDoc } from "./preferences";

const NO_PLUGIN_LINES: Record<string, SavedPluginLine> = {};

/**
 * Purpose: what the workspace's tabs read from the drawn network as a whole: the cable car and ferry lines of the
 * plugin tools that are on, the drawn stations as the network map has them, the whole published network's
 * timetable, the run's ridership moved with the frequency elasticity, and the on-demand zones of the plugins on.
 * Inputs: the plugin lines' drawing (`pluginDoc`, the `plugin-lines` document), the project's plugin tools, the
 * railway, street lines and published rail timetable, the project preferences, the ridership of the run shown and
 * the on-demand zones per tool. Output: the values below; no side effects.
 */
export function useNetworkData({
  pluginDoc: doc,
  pluginTools,
  railway,
  streetLines,
  railLines,
  preferences,
  runRidership,
  demandZones,
}: {
  pluginDoc: PluginLinesDoc | null | undefined;
  pluginTools: readonly { id: string }[];
  railway: Network | null;
  streetLines: StreetLinesDoc | null;
  railLines: Timetable | null;
  preferences: PreferencesDoc | null;
  runRidership: DemandRidership | null;
  demandZones: Record<string, DemandZone | null>;
}) {
  // Cable car and ferry lines of the plugin tools, per tool: the drawing, the line the journey
  // planner rides and the shape the noise map needs.
  // Lines drawn with the tools of a plugin that is now off stay in the project but are not shown or counted
  // until the plugin is on again. A tool's further lines are kept under `<tool id>-2`, `<tool id>-3`…
  const pluginDoc = doc?.tools ?? NO_PLUGIN_LINES;
  const toolOn = useMemo(() => {
    const on = pluginTools.map((x) => x.id);
    return (key: string) => lineToolId(key, on) !== null;
  }, [pluginTools]);
  const pluginSaved = useMemo(() => {
    const kept = Object.entries(pluginDoc).filter(([key]) => toolOn(key));
    return kept.length === Object.keys(pluginDoc).length ? pluginDoc : Object.fromEntries(kept);
  }, [pluginDoc, toolOn]);
  const pluginLines: Record<string, PluginLineInput | null> = useMemo(
    () => Object.fromEntries(Object.entries(pluginSaved).map(([id, x]) => [id, pluginLineOf(x)])),
    [pluginSaved],
  );
  // The same list while the lines do not change: the journey planner redraws its network when it changes.
  const pluginLineList = useMemo(
    () => Object.values(pluginLines).filter((l): l is PluginLineInput => l !== null),
    [pluginLines],
  );

  // The drawn stations as the network map has them, for the journey planner's step-free stops, bike and car
  // parking and tariff zones.
  const pluginLinesKey = JSON.stringify(pluginLineList);
  const stationNet = useMemo(
    () =>
      schematicNetwork(
        railway,
        streetLines,
        JSON.parse(pluginLinesKey) as PluginLineInput[],
        preferences?.values,
      ),
    [railway, streetLines, pluginLinesKey, preferences?.values],
  );

  // The whole published network for the benefit tables, with the cost tables' line ids.
  const pluginKey = JSON.stringify(pluginLines);
  const networkTimetable = useMemo(
    () => projectTimetable(streetLines?.lines ?? [], railLines ?? null, pluginLineList),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pluginKey` stands for the plugin lines
    [streetLines, railLines, pluginKey],
  );
  // The run's ridership, moved with the frequency elasticity on lines whose timetable changed since (#336).
  const usedRidership = useMemo(() => {
    if (!runRidership?.departures) return runRidership;
    const w = periodWindows(preferences);
    const hours = Object.fromEntries(Object.entries(w).map(([k, [a, b]]) => [k, (b - a) / 3600]));
    const now = lineDepartures(transitOf(networkTimetable, preferences).lines, hours);
    const e = benefitParam("benefit.ridership.frequency_elasticity", "*", preferences?.values)[1];
    return withFrequency(runRidership, now, e);
  }, [runRidership, networkTimetable, preferences]);

  // On-demand zones of a plugin that is now off are left out of the journey planner too.
  const demandZoneList = Object.entries(demandZones)
    .filter(([id]) => toolOn(id))
    .map(([, z]) => z)
    .filter((z): z is DemandZone => z !== null);

  return { pluginSaved, pluginLineList, stationNet, networkTimetable, usedRidership, demandZoneList };
}
