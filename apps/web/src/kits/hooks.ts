/** React hooks the kit editors (cable car, ferry, on-demand zone) share. */
import type { Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useRef } from "react";
import { ensureKitLayers, removeKitLayers, saveLocal, setKitColor } from "./mapLayers";

/**
 * Purpose: the editor's map layers under `prefix`, made once per map and removed with the editor, in the line's
 * colour.
 */
export function useKitLayers(map: MapLibreMap | null | undefined, prefix: string, color: string): void {
  useEffect(() => {
    if (!map) return;
    ensureKitLayers(map, prefix, color);
    return () => removeKitLayers(map, prefix);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layers are made once per map; setKitColor follows the colour
  }, [map]);
  useEffect(() => {
    if (map) setKitColor(map, prefix, color);
  }, [map, prefix, color]);
}

/** Purpose: keep the document in this device's storage under `key` while `keep` (a line saved with the project is not). */
export function useLocalCopy(key: string, doc: unknown, keep = true): void {
  useEffect(() => {
    if (keep) saveLocal(key, doc);
  }, [key, doc, keep]);
}

/**
 * Purpose: whether a line opened with nothing drawn is still as it was opened. Such a line is saved only once the
 * planner changes it: opening the tool's tab saved an empty line (Webtop retest 14 Dec: "Cable car 1").
 * Inputs: the document on opening and whether it was empty. Output: a stable test of the current document; after
 * the first change it answers false for good.
 */
export function useUnchangedSinceOpenedEmpty<T>(doc: T, empty: boolean): (current: T) => boolean {
  const opened = useRef(empty ? JSON.stringify(doc) : null);
  return useCallback((current: T) => {
    if (opened.current === null) return false;
    if (JSON.stringify(current) === opened.current) return true;
    opened.current = null;
    return false;
  }, []);
}
