import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect } from "react";
import { getLogger } from "../../logging/logger";
import { type StreetLayoutOptions, useStreetLayout } from "./useStreetLayout";

const log = getLogger("street-layout");

/**
 * Purpose: the street layout on a map tab that does not edit it (Simulator, Create, GIS views other than street
 * setups, the plugins' map tabs): the same streets, lanes, junctions, bridges and tunnels as the GIS tab's street
 * setup tool draws, read-only, with the street lines in one grey (no priority legend here). Layout editing is only
 * in the GIS tab.
 * Side effects: see useStreetLayout; problems go to the log only, as the tabs that show it do not edit streets.
 */
export function StreetLayoutLayer({ map, ...options }: { map: MapLibreMap | null } & StreetLayoutOptions) {
  // The transit priority colours and their legend are the GIS tab's: here the streets are one quiet grey (O23).
  const { error, laneError } = useStreetLayout(map, { ...options, plain: true });
  useEffect(() => {
    if (error) log.warn({ error }, "the streets cannot be loaded");
  }, [error]);
  useEffect(() => {
    if (laneError) log.warn({ error: laneError }, "the lanes cannot be drawn");
  }, [laneError]);
  return null;
}
