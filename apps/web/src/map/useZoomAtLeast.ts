import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useState } from "react";

/**
 * Purpose: whether the map is zoomed in to at least `z`, updated as the zoom crosses it (not on every frame),
 * so a marker drawn in HTML can switch between its dot and its full symbol (map/stopRules).
 */
export function useZoomAtLeast(map: MapLibreMap | null, z: number): boolean {
  const [atLeast, setAtLeast] = useState(() => (map ? map.getZoom() >= z : true));
  useEffect(() => {
    if (!map) return;
    const check = () => setAtLeast(map.getZoom() >= z);
    check();
    map.on("zoom", check);
    return () => {
      map.off("zoom", check);
    };
  }, [map, z]);
  return atLeast;
}
