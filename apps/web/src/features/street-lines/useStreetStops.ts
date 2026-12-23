import type { Map as MapLibreMap } from "maplibre-gl";
import type { RefObject } from "react";
import { activeLanguage } from "../../i18n/i18n";
import type { ConsoleKind } from "../../shell/messageConsole";
import { basemapLabels, featuresFromLabels, preferTransitKind } from "../naming/labels";
import { describeChoice, describeClash, nameForNewPlace, renamePlace } from "../naming/names";
import { placesOtherThan } from "../naming/registry";
import { stopPlaces } from "./streetEditorDefaults";
import type { LineView, PointKind, StreetEngine } from "./types";
import type { RunOnEngine } from "./useStreetDepots";

/**
 * Purpose: the street line editor's stop naming: a via point that becomes a stop joins a stop nearby or is named
 * after what is around it, and renaming a stop renames its whole station group. Inputs: the map (for its labels),
 * the editor's `run`, the latest view, the names the planner gave by point id, the station grouping distance and
 * where notes go. Output: the two panel actions. Side effects: changes the engine's names and remembers them.
 */
export function useStreetStops({
  map,
  run,
  latest,
  named,
  groupingM,
  setNote,
}: {
  map: MapLibreMap | null;
  run: RunOnEngine;
  latest: RefObject<{ view: LineView }>;
  named: RefObject<Map<number, string>>;
  groupingM: number | undefined;
  setNote: (text: string | null, kind?: ConsoleKind) => void;
}) {
  /** Purpose: name a point (empty: the street's name again) and remember it for saving. */
  const nameIt = (e: StreetEngine, id: number, name: string) => {
    if (name.trim()) named.current.set(id, name);
    else named.current.delete(id);
    return e.setName(id, name);
  };

  /** A via point that becomes a stop joins a stop nearby, or is named after what is around it. */
  const setKind = (id: number, kind: PointKind) =>
    run((e) => {
      const was = latest.current.view.points.find((p) => p.id === id)?.kind;
      let v = e.setKind(id, kind);
      const p = v.points.find((q) => q.id === id);
      if (was !== "via" || kind === "via" || !p) return v;
      const places = [...placesOtherThan("street"), ...stopPlaces(v).filter((q) => q.id !== `street:${id}`)];
      const features = preferTransitKind(featuresFromLabels(basemapLabels(map, p.lonlat), p.lonlat), "bus");
      const choice = nameForNewPlace(p.lonlat, {
        places,
        features,
        fallback: p.name,
        radiusM: groupingM,
        language: activeLanguage(),
      });
      if (choice.name !== p.name) v = nameIt(e, id, choice.name);
      setNote(describeChoice(choice, "stop"));
      return v;
    });

  /** Renaming a stop renames its whole station group; a name used farther away gets a number. */
  const setPointName = (id: number, name: string) =>
    run((e) => {
      const v0 = latest.current.view;
      if (!name.trim() || v0.points.find((p) => p.id === id)?.kind === "via") return nameIt(e, id, name);
      const r = renamePlace(
        `street:${id}`,
        name,
        [...placesOtherThan("street"), ...stopPlaces(v0)],
        groupingM,
      );
      let v = v0;
      for (const m of r.members) if (m.startsWith("street:")) v = nameIt(e, Number(m.slice(7)), r.name);
      setNote(describeClash(r, groupingM), "warning");
      return v;
    });

  return { setKind, setPointName };
}
