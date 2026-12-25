import { activeLanguage, tNow } from "../../../i18n/i18n";
import { basemapLabels, featuresFromLabels, preferTransitKind } from "../../naming/labels";
import { describeChoice, nameForNewPlace, STATION_PLACE_RADIUS_M } from "../../naming/names";
import { placesOtherThan } from "../../naming/registry";
import { snapToOtherProjects } from "../../other-projects/snap";
import { addStation, fallbackStationName, stationPlaces } from "../doc";
import type { RailEditorEngine } from "../editorEngine";
import { editViewOf, stationOnTrack } from "../trackEdit";
import type { LonLat, Network } from "../types";
import type { ClickContext, ClickState } from "./context";

/**
 * Purpose: a click with the Station tool: a new station there, named from the map, and on a track when dropped on
 * one. Side effects: changes the drawing, selects the station and goes back to Select.
 */
export function stationClick(
  c: ClickContext,
  s: ClickState,
  e: RailEditorEngine,
  ll: LonLat,
  at: [number, number],
): void {
  const { map, engine, say, setDoc, setSel, setTool, setNote, pxToM, local } = c;
  const params = s.view?.params;
  // Next to an existing stop or station it is part of that one; otherwise named from the map.
  const places = [...placesOtherThan("rail"), ...stationPlaces(s.doc, s.view)];
  const choice = nameForNewPlace(ll, {
    places,
    // A station is named after the place it serves, which can be a few kilometres off in open country.
    features: preferTransitKind(
      featuresFromLabels(basemapLabels(map, ll, STATION_PLACE_RADIUS_M), ll, "station"),
      "rail",
    ),
    kind: "station",
    fallback: fallbackStationName(
      s.doc,
      places.map((p) => p.name),
    ),
    radiusM: s.stationGroupingM,
    language: activeLanguage(),
  });
  setNote(describeChoice(choice, "station"), "suggestion");
  // Close to a stop or station of another project shown on the map: onto it.
  const snapped = snapToOtherProjects(map, ll);
  const [d, id] = addStation(s.doc, snapped ? e.toLocal(s.doc.origin, snapped.lonlat) : at, {
    ...s.stationOpts,
    platformLength: params?.platform_length_m ?? 120,
    name: choice.name,
  });
  const place = (doc: Network) => {
    setDoc(doc);
    setSel({ id });
    setTool("select");
  };
  // Dropped on a track: on its line, turned along it, and the track runs through it (B059 / O53). One change,
  // so one Undo takes it back.
  if (snapped || !s.view) return place(d);
  const view = s.view;
  void e.nearestTrack(ll, pxToM(10)).then(
    (hit) => {
      if (engine.current !== e) return;
      if (!hit || !d.tracks.some((t) => t.id === hit.track)) return place(d);
      const r = stationOnTrack(d, editViewOf(view), id, hit.track, hit.s, local);
      if ("error" in r) {
        place(d);
        return say(tNow("rail.say.stationNotOnTrack", { why: tNow(r.error) }));
      }
      place(r.doc);
      // Moved along the track to where it fits: say how far, as a split does.
      const moved = Math.round(r.movedM ?? 0);
      const onTrack = tNow("rail.say.stationOnTrack");
      setNote(moved >= 1 ? `${onTrack} ${tNow("rail.say.stationMoved", { m: moved })}` : onTrack, "system");
    },
    () => place(d),
  );
}
