import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo } from "react";
import { type Peer, peerColor, type Shape } from "./live";

/** Ids of the layers: no tool's prefix, so no tool removes them and no click reaches them. */
const SRC = "live-peers";
const LAYERS: LayerSpecification[] = [
  {
    id: "live-peers-fill",
    type: "fill",
    source: SRC,
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": ["get", "color"], "fill-opacity": 0.15 },
  },
  {
    id: "live-peers-line",
    type: "line",
    source: SRC,
    filter: ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 5, "line-opacity": 0.75 },
  },
  {
    id: "live-peers-point",
    type: "circle",
    source: SRC,
    filter: ["all", ["==", ["geometry-type"], "Point"], ["!", ["has", "name"]]],
    paint: {
      "circle-radius": 8,
      "circle-color": "rgba(0,0,0,0)",
      "circle-stroke-color": ["get", "color"],
      "circle-stroke-width": 3,
    },
  },
  {
    id: "live-peers-name",
    type: "symbol",
    source: SRC,
    filter: ["has", "name"],
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Bold"],
      "text-size": 12,
      "text-anchor": "bottom-left",
      "text-offset": [0.4, -0.4],
      "text-allow-overlap": true,
    },
    paint: { "text-color": "#ffffff", "text-halo-color": ["get", "color"], "text-halo-width": 2.5 },
  },
];
const IDS = LAYERS.map((l) => l.id);

/** Purpose: the first position of a geometry's coordinates, where the name label goes. */
function firstPosition(c: unknown): [number, number] | null {
  if (!Array.isArray(c)) return null;
  if (typeof c[0] === "number" && typeof c[1] === "number") return [c[0], c[1]];
  return c.length ? firstPosition(c[0]) : null;
}

/**
 * Purpose: what the others have selected, as one GeoJSON: each outline in the person's colour and their name at
 * its start. A person with two windows shows both.
 */
export function peerFeatures(peers: readonly Peer[], nameOf: (p: Peer) => string): Shape {
  const features: Shape["features"] = [];
  for (const p of peers) {
    const shape = p.where?.shape;
    if (!shape?.features.length) continue;
    const color = peerColor(p.userId);
    for (const f of shape.features)
      features.push({ type: "Feature", properties: { color }, geometry: f.geometry });
    const at = firstPosition(shape.features[0]!.geometry.coordinates);
    if (at)
      features.push({
        type: "Feature",
        properties: { color, name: nameOf(p) },
        geometry: { type: "Point", coordinates: at },
      });
  }
  return { type: "FeatureCollection", features };
}

/**
 * The objects the others in the project have selected, outlined on the map in their colours with their names, on
 * top of every tool's layers (10 §1.2 presence). Only shapes the server checked arrive here.
 */
export function PeerOutlines({
  map,
  peers,
  nameOf,
}: {
  map: MapLibreMap | null;
  peers: readonly Peer[];
  nameOf: (p: Peer) => string;
}) {
  const data = useMemo(() => peerFeatures(peers, nameOf), [peers, nameOf]);
  useEffect(() => {
    if (!map) return;
    const add = () => {
      if (!map.getSource(SRC))
        map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      for (const l of LAYERS) if (!map.getLayer(l.id)) map.addLayer(l);
    };
    // Tools add their layers later; the outlines stay above them.
    const onTop = () => {
      const layers = map.getStyle()?.layers ?? [];
      const last = layers.slice(-IDS.length).map((l) => l.id);
      if (last.join() === IDS.join()) return;
      for (const id of IDS) if (map.getLayer(id)) map.moveLayer(id);
    };
    add();
    map.on("styledata", onTop);
    return () => {
      map.off("styledata", onTop);
      if (!map.getStyle?.()) return;
      for (const id of [...IDS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SRC)) map.removeSource(SRC);
    };
  }, [map]);
  useEffect(() => {
    (map?.getSource(SRC) as GeoJSONSource | undefined)?.setData(
      data as Parameters<GeoJSONSource["setData"]>[0],
    );
  }, [map, data]);
  return null;
}
