import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import { planFindings, useSimulationFindings } from "../capacity/simulationFindings";
import { depotRules, lineVehicle } from "../depots/model";
import { sharedTile } from "../street-layout/cache";
import type { LaneEngine, LaneEngineLoader, SweptOutput } from "../street-setup/lanes";
import type { StreetSetup } from "../street-setup/types";
import { drawSwept } from "./mapLayers";
import type { Check } from "./summary";
import { sweptChecks, sweptFeatures, sweptInput, sweptTiles } from "./swept";
import type { LineView, RoutingRules, TileFetcher, VehicleProfile } from "./types";

/**
 * Purpose: the street line editor's checks that are worked out apart from the route: the swept path of the line's
 * vehicle at its turns and stops (#292), drawn on the map, and what the last simulation replay found about the
 * line. Inputs: the map, the line and its vehicle, the street setups, and the loaders the editor was given.
 * Output: the swept path state, its checks and the simulation's. Side effects: loads the lane engine and street
 * tiles when the check is on, disposes of the engine on unmount, and draws the swept path.
 */
export function useStreetChecks({
  map,
  showSwept,
  profile,
  vehicle,
  view,
  prefs,
  trafficSide,
  streetSetups,
  setupsJson,
  fetchTile,
  loadLanes,
  ready,
  lineId,
}: {
  map: MapLibreMap | null;
  showSwept: boolean;
  profile: VehicleProfile | null;
  vehicle: string | null;
  view: LineView;
  prefs: Record<string, number> | undefined;
  trafficSide: RoutingRules["traffic_side"] | undefined;
  streetSetups: readonly StreetSetup[];
  /** The street setups as JSON, which the check runs again for when they change. */
  setupsJson: string;
  fetchTile: TileFetcher;
  loadLanes: LaneEngineLoader;
  ready: boolean;
  /** The saved line's id, whose simulation findings are listed. */
  lineId: string | undefined;
}) {
  const { t } = useI18n();
  // The swept path of the line's vehicle at its turns and stops (#292), worked out by the lane engine on the street
  // tiles under the route when the planner turns it on, and again shortly after the line changes.
  const [swept, setSwept] = useState<{ out: SweptOutput | null; busy: boolean; error: string | null }>({
    out: null,
    busy: false,
    error: null,
  });
  const lanes = useRef<Promise<LaneEngine | null> | null>(null);
  const laneTiles = useRef(new Set<string>());
  useEffect(
    () => () => {
      void lanes.current?.then((e) => e?.dispose()).catch(() => {});
    },
    [],
  );
  const sweptJob = useMemo(() => {
    if (!showSwept || !profile || view.legs.length === 0) return null;
    const input = sweptInput(view, lineVehicle({ profile, vehicle }), depotRules(prefs));
    return { input, tiles: sweptTiles(view), key: JSON.stringify(input) };
  }, [showSwept, profile, vehicle, view, prefs]);
  const sweptKey = sweptJob?.key ?? null;
  const side = trafficSide ?? "right";
  useEffect(() => {
    if (!sweptJob) {
      setSwept({ out: null, busy: false, error: null });
      return;
    }
    let alive = true;
    setSwept((s) => ({ ...s, busy: true, error: null }));
    const timer = setTimeout(() => {
      void (async () => {
        try {
          lanes.current ??= loadLanes();
          const e = await lanes.current;
          if (!e) throw new Error("this browser cannot run the lane engine");
          await Promise.all(
            sweptJob.tiles
              .filter((k) => !laneTiles.current.has(k))
              .map(async (k) => {
                const [x, y] = k.split("/").map(Number);
                e.addTile(k, await sharedTile(fetchTile, x!, y!));
                laneTiles.current.add(k);
              }),
          );
          const out = await e.swept(sweptJob.tiles, streetSetups, side, sweptJob.input);
          if (alive) setSwept({ out, busy: false, error: null });
        } catch (err) {
          if (alive) setSwept({ out: null, busy: false, error: engineErrorText(err) });
        }
      })();
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sweptKey` stands for the job; the setups by their JSON
  }, [sweptKey, setupsJson, side, fetchTile, loadLanes]);
  // What the last simulation replay found about this line (by its saved id), as warnings of the plan.
  const findings = useSimulationFindings();
  const simulationList = useMemo<Check[]>(
    () =>
      lineId
        ? planFindings(findings, `street:${lineId}`, t).map((f) => ({
            sev: "warn",
            text: f.text,
            detail: f.detail,
            ...(f.at ? { at: f.at } : {}),
          }))
        : [],
    [findings, lineId, t],
  );
  const sweptList = useMemo(
    () => (swept.out ? sweptChecks(swept.out, view, t) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stop names of the view
    [swept.out, view.points, t],
  );
  useEffect(() => {
    if (map && map.getSource("sl-swept")) drawSwept(map, swept.out ? sweptFeatures(swept.out) : null);
  }, [map, swept.out, ready, trafficSide]);
  return { swept, sweptList, simulationList };
}
