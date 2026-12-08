import type {
  GeoJSONSource,
  LayerSpecification,
  MapMouseEvent,
  Map as MapLibreMap,
  MapGeoJSONFeature,
} from "maplibre-gl";
import { Popup } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { setOtherProjectSnapPoints } from "../features/other-projects/snap";
import {
  type FeatureKind,
  type OtherProjectLayer,
  shownFeatures,
  snapPointsOf,
} from "../features/other-projects/snapshot";
import { useI18n } from "../i18n/i18n";
import { sideOffset } from "../map/sideBySide";

/** Layer id prefix of the other projects' layers: `xp-<project id>~<part>` (map/layerStack: row `project:<id>`). */
export const OTHER_PROJECT_PREFIX = "xp-";
const sourceId = (projectId: string) => `${OTHER_PROJECT_PREFIX}${projectId}`;
const layerId = (projectId: string, part: string) => `${OTHER_PROJECT_PREFIX}${projectId}~${part}`;

/** The parts of one layer, bottom first, and whether a click on them says what they are. */
// Each spec is a layer without its id and source, which each project's copy gets.
const PARTS: { part: string; clickable: boolean; spec: Record<string, unknown> }[] = [
  {
    part: "depot-fill",
    clickable: true,
    spec: {
      type: "fill",
      filter: ["==", ["get", "kind"], "depot"],
      paint: { "fill-color": "#94a3b8", "fill-opacity": 0.2 },
    },
  },
  {
    part: "depot-line",
    clickable: false,
    spec: {
      type: "line",
      filter: ["==", ["get", "kind"], "depot"],
      paint: { "line-color": "#475569", "line-width": 1.5, "line-dasharray": [1, 2] },
    },
  },
  {
    part: "tracks",
    clickable: true,
    spec: {
      type: "line",
      filter: ["==", ["get", "kind"], "track"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#334155", "line-width": 2, "line-opacity": 0.6, "line-dasharray": [3, 1.5] },
    },
  },
  {
    part: "lines",
    clickable: true,
    spec: {
      type: "line",
      filter: ["==", ["get", "kind"], "line"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#64748b"],
        "line-width": 3,
        "line-opacity": 0.4,
        "line-dasharray": [2, 1],
        "line-offset": sideOffset(4),
      },
    },
  },
  {
    part: "platforms",
    clickable: false,
    spec: {
      type: "fill",
      filter: ["==", ["get", "kind"], "platform"],
      minzoom: 14,
      paint: { "fill-color": "#e2e8f0", "fill-outline-color": "#64748b", "fill-opacity": 0.7 },
    },
  },
  {
    part: "stops",
    clickable: true,
    spec: {
      type: "circle",
      filter: ["==", ["get", "kind"], "stop"],
      minzoom: 11,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2, 16, 5] as never,
        "circle-color": "#ffffff",
        "circle-stroke-color": ["coalesce", ["get", "color"], "#64748b"] as never,
        "circle-stroke-width": 1.5,
        "circle-opacity": 0.8,
      },
    },
  },
  {
    part: "stations",
    clickable: true,
    spec: {
      type: "circle",
      filter: ["==", ["get", "kind"], "station"],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3, 14, 7] as never,
        "circle-color": "#ffffff",
        "circle-stroke-color": "#334155",
        "circle-stroke-width": 2,
        "circle-stroke-opacity": 0.8,
      },
    },
  },
];

const fc = (features: readonly object[]) => ({ type: "FeatureCollection" as const, features });

/** One thing a click found: its kind, name and, for a stop, the lines that call there. */
export interface ClickedItem {
  kind: Exclude<FeatureKind, "platform">;
  name: string;
  lines: string[];
}

/**
 * Purpose: what a click on the other projects' layers found, by project, each thing once: a stop of several lines
 * is one stop with those lines.
 * Inputs: the features under the click (their layer ids name the project). Output: project id → things found.
 */
export function clickedItems(features: readonly Pick<MapGeoJSONFeature, "layer" | "properties">[]) {
  const out = new Map<string, ClickedItem[]>();
  for (const f of features) {
    const id = f.layer.id;
    if (!id.startsWith(OTHER_PROJECT_PREFIX)) continue;
    const projectId = id.slice(OTHER_PROJECT_PREFIX.length).replace(/~.*$/, "");
    const p = (f.properties ?? {}) as { kind?: string; name?: string; line?: string };
    if (!p.kind || p.kind === "platform") continue;
    const kind = p.kind as ClickedItem["kind"];
    const name = p.name ?? "";
    const list = out.get(projectId) ?? [];
    out.set(projectId, list);
    const same = list.find((x) => x.kind === kind && x.name === name);
    if (same) {
      if (p.line && !same.lines.includes(p.line)) same.lines.push(p.line);
    } else list.push({ kind, name, lines: p.line ? [p.line] : [] });
  }
  return out;
}

/**
 * Purpose: draw the other projects picked in Map layers as read-only layers (#319): each project's snapshot,
 * only the elements switched on for it. A click on a line, stop, station, depot or track says what it is; new
 * stops and stations snap to the stops and stations shown (features/other-projects/snap).
 * Inputs: the map, the layers saved with the project, and which of them are switched on in the layer list.
 * Side effects: adds `xp-` sources and layers to the map, and removes them on close.
 */
export function OtherProjectLayers({
  map,
  layers,
  isOn,
}: {
  map: MapLibreMap | null;
  layers: readonly OtherProjectLayer[];
  isOn: (projectId: string) => boolean;
}) {
  const { t, language } = useI18n();
  const ids = layers.map((l) => l.projectId).join("\n");

  // Sources and layers, one set per project; a project taken away takes its own.
  useEffect(() => {
    if (!map) return;
    const pids = ids ? ids.split("\n") : [];
    for (const pid of pids) {
      if (!map.getSource(sourceId(pid)))
        map.addSource(sourceId(pid), { type: "geojson", data: fc([]) as never });
      for (const p of PARTS)
        if (!map.getLayer(layerId(pid, p.part)))
          map.addLayer({ ...p.spec, id: layerId(pid, p.part), source: sourceId(pid) } as LayerSpecification);
    }
    return () => {
      if (!map.getStyle()) return;
      for (const pid of pids) {
        for (const p of [...PARTS].reverse())
          if (map.getLayer(layerId(pid, p.part))) map.removeLayer(layerId(pid, p.part));
        if (map.getSource(sourceId(pid))) map.removeSource(sourceId(pid));
      }
    };
  }, [map, ids]);

  useEffect(() => {
    if (!map) return;
    for (const l of layers)
      (map.getSource(sourceId(l.projectId)) as GeoJSONSource | undefined)?.setData(
        fc(shownFeatures(l)) as never,
      );
  }, [map, layers, ids]);

  // New stops and stations snap to the stops and stations of the projects switched on.
  const onKey = layers.map((l) => `${l.projectId}:${isOn(l.projectId) ? 1 : 0}`).join();
  useEffect(() => {
    setOtherProjectSnapPoints(layers.filter((l) => isOn(l.projectId)).flatMap(snapPointsOf));
    return () => setOtherProjectSnapPoints([]);
    // `onKey` stands for `isOn`.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onKey` stands for `isOn`
  }, [layers, onKey]);

  // A click on a project's line, stop, station, depot or track says what it is.
  const latest = useRef({ layers, t, language });
  latest.current = { layers, t, language };
  useEffect(() => {
    if (!map) return;
    const popup = new Popup({ closeButton: true, closeOnClick: false, maxWidth: "280px" });
    // Any click that finds nothing of the other projects closes it (closeOnClick would close it again at once).
    const onClick = (ev: MapMouseEvent) => {
      const { layers: now, t: tr, language: lang } = latest.current;
      const clickable = now.flatMap((l) =>
        PARTS.filter((p) => p.clickable)
          .map((p) => layerId(l.projectId, p.part))
          .filter((id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none"),
      );
      if (!clickable.length) return void popup.remove();
      const { x, y } = ev.point;
      const hits = map.queryRenderedFeatures(
        [
          [x - 4, y - 4],
          [x + 4, y + 4],
        ],
        { layers: clickable },
      );
      const found = clickedItems(hits);
      if (!found.size) return void popup.remove();
      const el = document.createElement("div");
      el.className = "text-sm";
      el.setAttribute("role", "status");
      for (const [pid, items] of found) {
        const layer = now.find((l) => l.projectId === pid);
        if (!layer) continue;
        const head = document.createElement("p");
        head.className = "m-0 font-semibold";
        head.textContent = layer.name;
        el.append(head);
        const ul = document.createElement("ul");
        ul.className = "m-0 list-none p-0";
        // Stations and stops first, then lines, depots and track.
        const order: ClickedItem["kind"][] = ["station", "stop", "line", "depot", "track"];
        const sorted = [...items].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
        // One "Track" is enough, however many pieces were under the click.
        const seen = new Set<string>();
        for (const it of sorted.slice(0, 8)) {
          const k = `${it.kind}|${it.name}`;
          if (seen.has(k)) continue;
          seen.add(k);
          const li = document.createElement("li");
          const kind = tr(`otherProjects.kind.${it.kind}`);
          li.textContent = it.name ? `${kind}: ${it.name}` : kind;
          if (it.lines.length) {
            const lines = document.createElement("span");
            lines.className = "block text-xs text-slate-500";
            lines.textContent = tr("otherProjects.click.lines", { lines: it.lines.join(", ") });
            li.append(lines);
          }
          ul.append(li);
        }
        el.append(ul);
        const note = document.createElement("p");
        note.className = "m-0 mt-1 text-xs text-slate-500";
        note.textContent = tr("otherProjects.click.note", {
          date: new Date(layer.takenAt).toLocaleDateString(lang, { dateStyle: "medium" }),
        });
        el.append(note);
      }
      popup.setLngLat(ev.lngLat).setDOMContent(el).addTo(map);
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
      popup.remove();
    };
  }, [map]);

  return null;
}
