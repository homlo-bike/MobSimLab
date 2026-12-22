/**
 * Finding what is under the pointer on the railway map: connection points, station ends nearby and free track ends,
 * the pixels-to-metres scale, and the label that names the station tracks the next click joins.
 */
import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { hintKey, trackHint, type TrackHint } from "./connectionHint";
import { pickConnection } from "./connectionPick";
import { labelElement } from "./editorDom";
import { sameAnchor } from "./editorState";
import { drawTrackEnds } from "./mapLayers";
import type { RailTool } from "./RailPanel";
import { freeTrackEnds, type TrackEnd } from "./trackEnds";
import type { Anchor, ConnectionView, LonLat, Network, RailView, Track } from "./types";

/** How much nearer (px) one line of a double track's end must be than the whole end to be picked instead. */
const LINE_END_PX = 4;

interface Inputs {
  /** The map; null until it has loaded. */
  map: MapLibreMap | null;
  /** The latitude the scale is worked out at. */
  lat: number;
  /** Degrees to the drawing's local metres. */
  local: (ll: LonLat) => [number, number];
  /** The last view the engine built. */
  lastView: MutableRefObject<RailView | null>;
  /** The drawing, its view, the track being drawn and the tool in hand. */
  doc: Network | null;
  view: RailView | null;
  draft: Track | null;
  tool: RailTool;
  /** Whether the station tracks under the pointer are named where connection points overlap. */
  trackHintOn: boolean;
}

/**
 * Purpose: what lies under the pointer on the railway map. Inputs: see `Inputs`. Output: the pixels-to-metres
 * scale, the connection point at a point, the hint shown for it, whether a station end is near, and the free track
 * end at a point. Side effects: draws the free track ends and the hint label on the map.
 */
export function useRailPicking({ map, lat, local, lastView, doc, view, draft, tool, trackHintOn }: Inputs) {
  const { t } = useI18n();
  const pxToM = useCallback(
    (px: number) => {
      if (!map) return px;
      const z = map.getZoom();
      return (px * 78271.517 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;
    },
    [map, lat],
  );

  // How many connection points the last `connectionAt` found under the pointer.
  const underPointer = useRef(0);
  const connectionAt = useCallback(
    (
      pt: { x: number; y: number },
      wantTracks: number | null,
      from: [number, number] | null = null,
      not: Anchor | null = null,
    ): ConnectionView | null => {
      if (!map) return null;
      // Found by where the points are, not by what the map has drawn: a click right after a station was
      // placed or the tool was chosen comes before the map has drawn its points, and landed on the bare map.
      // The reach is the drawn point (radius 5 px, 7 for a double track, 2 of outline) plus 9 px.
      const conns = lastView.current?.connections ?? [];
      const found = conns.filter((c) => {
        if (wantTracks !== null && c.tracks !== wantTracks) return false;
        // The point a track being drawn starts from is no place for it to end.
        if (not && sameAnchor(c.anchor, not)) return false;
        const p = map.project(c.lonlat);
        const reach = 9 + (c.tracks === 2 ? 7 : 5) + 2;
        return Math.abs(p.x - pt.x) <= reach && Math.abs(p.y - pt.y) <= reach;
      });
      const unique = found;
      underPointer.current = found.length;
      return pickConnection(
        unique.map((c) => {
          const p = map.project(c.lonlat);
          return { c, px: Math.hypot(p.x - pt.x, p.y - pt.y), at: local(c.lonlat) };
        }),
        conns,
        from,
      );
    },
    [map, local, lastView],
  );

  // The station tracks the next click joins, named beside the pointer where connection points overlap.
  const [hint, setHint] = useState<TrackHint | null>(null);
  const showHint = useCallback(
    (taken: ConnectionView | null) => {
      const next = trackHintOn
        ? trackHint(
            taken,
            underPointer.current,
            (id) => lastView.current?.stations.find((s) => s.id === id)?.name ?? "",
          )
        : null;
      setHint((cur) => (hintKey(cur) === hintKey(next) ? cur : next));
    },
    [trackHintOn, lastView],
  );
  const hintMarker = useRef<Marker | null>(null);
  const hintText = hint
    ? t(hint.tracks.length > 1 ? "rail.under.tracks" : "rail.under.track", {
        station: hint.station || t("rail.under.station"),
        a: hint.tracks[0] ?? 0,
        b: hint.tracks[hint.tracks.length - 1] ?? 0,
      })
    : null;
  useEffect(() => {
    hintMarker.current?.remove();
    hintMarker.current = null;
    if (!map || !hint || !hintText) return;
    const el = labelElement(hintText);
    el.dataset.trackHint = "";
    hintMarker.current = new Marker({ element: el, anchor: "top-left", offset: [14, 10] })
      .setLngLat(hint.lonlat)
      .addTo(map);
    return () => {
      hintMarker.current?.remove();
      hintMarker.current = null;
    };
  }, [map, hint, hintText]);
  // The hint belongs to the track tool and to the pointer over the map.
  useEffect(() => {
    setHint(null);
  }, [tool, draft?.id]);
  useEffect(() => {
    if (!map) return;
    const off = () => setHint(null);
    map.on("mouseout", off);
    return () => {
      map.off("mouseout", off);
    };
  }, [map]);

  // Whether a station end with connections for `wantTracks` tracks is within `px` of a click that hit
  // none, to warn instead of starting or ending a track that joins nothing there.
  const stationEndNear = useCallback(
    (pt: { x: number; y: number }, px: number, wantTracks: number): boolean => {
      if (!map) return false;
      return (lastView.current?.connections ?? []).some((c) => {
        if (c.anchor.type !== "station" || c.tracks !== wantTracks) return false;
        const p = map.project(c.lonlat);
        return Math.hypot(p.x - pt.x, p.y - pt.y) <= px;
      });
    },
    [map, lastView],
  );

  // Free ends of the drawn tracks: snap points for new tracks, like the stations' connection points.
  const trackEnds = useMemo(
    () => (doc && view ? freeTrackEnds(doc, view, draft?.id ?? null) : []),
    [doc, view, draft?.id],
  );
  const trackEndsRef = useRef<TrackEnd[]>(trackEnds);
  trackEndsRef.current = trackEnds;
  useEffect(() => {
    if (map && map.getSource("rd-track-ends")) drawTrackEnds(map, trackEnds);
  }, [map, trackEnds]);
  const trackEndAt = useCallback(
    (pt: { x: number; y: number }, wantTracks: number | null): TrackEnd | null => {
      if (!map) return null;
      let best: { e: TrackEnd; d: number } | null = null;
      for (const e of trackEndsRef.current) {
        // A whole end of the other number of tracks too: a single track drawn to a double track's middle snap point,
        // or a double track to a single track's end, merges into it (Homlo, 18 Dec 2026). One line of a double
        // track's end only for a single track.
        if (wantTracks !== null && e.line !== undefined && wantTracks !== 1) continue;
        const p = map.project(e.lonlat);
        const d = Math.hypot(p.x - pt.x, p.y - pt.y);
        // One line of a double track's end only when the click is clearly on it: zoomed out, the lines are a
        // pixel apart, and a click on the end took one of them, so a double track drawn on from there became a
        // single track 2 m beside the end that joined nothing (Syria test, 17 Dec).
        const rank = d + (e.line === undefined ? 0 : LINE_END_PX);
        if (d <= 10 && (!best || rank < best.d)) best = { e, d: rank };
      }
      return best?.e ?? null;
    },
    [map],
  );

  return { pxToM, connectionAt, showHint, stationEndNear, trackEndAt };
}
