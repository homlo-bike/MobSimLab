/**
 * Purpose: "What to improve" for one capacity period of a simulation, and its crowding on the map.
 * Inputs: the period's run and lines, the passenger loads worked out for it, the railway and street lines
 * (for the stops' places), the map, and whether this period's crowding shows on it.
 * Output: the findings list, and the map switch for the crowding when there are loads to draw.
 */
import { useEffect, useMemo, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { useEngineText } from "../../i18n/engine";
import { FindingsList } from "../advice/Findings";
import { capacityFindings } from "../capacity/advice";
import type { LineState } from "../capacity/CapacityResults";
import { crowdLinks, drawCrowding, linkPaths, removeCrowding, stopPlaces } from "../capacity/crowdMap";
import type { LineLoad } from "../capacity/loads";
import type { CapacityRun as Run } from "../capacity/types";
import { railLinkLines, trackLayerLines } from "../journey-planner/rides";
import { buildRailView } from "../railways/engine";
import { useHeldWhileHidden } from "../../shell/usePageVisible";
import type { Network } from "../railways/types";
import type { SavedStreetLine } from "../street-lines/saved";
import type { LonLat } from "../street-lines/types";

export function PeriodAdvice({
  run,
  lines,
  loads,
  railway,
  streetLines,
  map,
  crowdOnMap,
  setCrowdOnMap,
}: {
  run: Run;
  lines: readonly LineState[];
  loads: Record<string, LineLoad>;
  railway: Network | null;
  streetLines: readonly SavedStreetLine[];
  map: MapLibreMap | null;
  /** Whether this period's crowding is the one on the map (one period at a time). */
  crowdOnMap: boolean;
  setCrowdOnMap: (on: boolean) => void;
}) {
  const { t } = useI18n();
  const tx = useEngineText();
  const streets = useMemo(() => streetLines.map((line, index) => ({ line, index })), [streetLines]);
  const places = useMemo(
    () =>
      stopPlaces(
        railway,
        Object.keys(loads).filter((k) => k.startsWith("rail:")),
        streets,
      ),
    [railway, loads, streets],
  );
  // The tracks' centre lines, for drawing the rail links along the tracks: built only while the crowding shows.
  const [tracks, setTracks] = useState<LonLat[][]>([]);
  const railKey =
    map && crowdOnMap && railway?.tracks?.length && Object.keys(loads).some((k) => k.startsWith("rail:"))
      ? JSON.stringify(railway)
      : "";
  // Not built again for each save made in another tab while this page is in the background: once, when shown.
  const shownKey = useHeldWhileHidden(railKey);
  useEffect(() => {
    if (!shownKey) return;
    let live = true;
    void buildRailView(JSON.parse(shownKey) as Network)
      .then((view) => {
        if (live) setTracks(railLinkLines(trackLayerLines(view), view.stations));
      })
      .catch(() => live && setTracks([]));
    return () => {
      live = false;
    };
  }, [shownKey]);
  const crowd = useMemo(
    () => crowdLinks(loads, places, linkPaths(streets, tracks, places)),
    [loads, places, streets, tracks],
  );
  useEffect(() => {
    if (!map || !crowdOnMap) return;
    if (crowd.length > 0) drawCrowding(map, crowd);
    else removeCrowding(map);
    return () => removeCrowding(map);
  }, [map, crowd, crowdOnMap]);
  const findings = useMemo(
    () => capacityFindings(lines, run.params.occupancy_limit_share ?? 0.85, loads, [], t, tx, null, places),
    [lines, run, loads, t, tx, places],
  );
  return (
    <>
      <FindingsList
        findings={findings}
        onShow={map ? (at) => map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 15.5) }) : undefined}
      />
      {map && crowd.length > 0 && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={crowdOnMap} onChange={(e) => setCrowdOnMap(e.target.checked)} />
          {t("advice.crowdMap")}
        </label>
      )}
    </>
  );
}
