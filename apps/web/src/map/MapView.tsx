import {
  AttributionControl,
  type IControl,
  type Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
} from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  type Basemap,
  basemapStyle,
  availableOverlays,
  imageryBasemaps,
  imageryCredit,
  imageryTiles,
  onServerBasemaps,
  refreshServerBasemaps,
  rememberBasemap,
  rememberedBasemap,
  themedBasemap,
} from "./basemaps";
import { activePlugins } from "../plugins/registry";
import { isDark, useDark } from "../shell/theme";
import { applyMapTheme } from "./darkLayers";
import { applyStack } from "./applyStack";
import {
  blendOf,
  type Element,
  isOn,
  layerRows,
  type LayerStack,
  opacityOf,
  rememberedStack,
  rememberStack,
} from "./layerStack";
import { useLayerStackState } from "./layerStackContext";
import type { LegendEntry } from "./LayerPanel";
import { MapControls } from "./MapControls";
import { setToolHost } from "./MapTools";
import { createMap, NoMapNotice } from "./NoMapNotice";
import "./worker";
import { markBasemap, switchBasemap } from "./mapLayers";
import { applyBaseImagery, applyOverlays, rememberOverlays, rememberedOverlays } from "./overlays";

interface Props {
  /** Called once the map style has loaded, and with `null` when the map is removed. */
  onReady?: (map: MapLibreMap | null) => void;
  /** Legends of the helper layers, by row id (an open project's). */
  legends?: Record<string, readonly LegendEntry[]>;
}

const NO_ELEMENTS: readonly Element[] = [];

/** A MapLibre control that only holds an element React renders into (the place search and layer buttons). */
class HostControl implements IControl {
  constructor(private readonly el: HTMLElement) {}
  onAdd() {
    return this.el;
  }
  onRemove() {
    this.el.remove();
  }
}

/**
 * Purpose: full-size MapLibre map with the map style last picked in this browser and its attribution, the
 * place search and the layer control (the project's layers and the basemap group) above the zoom buttons.
 * Side effects: creates a WebGL map on mount and removes it on unmount.
 */
export function MapView({ onReady, legends }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const [map, setMap] = useState<MapLibreMap | null>(null);
  /** The map could not be made (no WebGL2): a notice shows in its place and the rest of the page keeps working. */
  const [noMap, setNoMap] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [basemap, setBasemap] = useState<Basemap>(rememberedBasemap);
  // The layer list: an open project's (saved in the person's account), else this browser's.
  const project = useLayerStackState();
  const [localStack, setLocalStack] = useState<LayerStack>(rememberedStack);
  const stack = project?.stack ?? localStack;
  const onStack = (next: LayerStack) => {
    if (project) project.onStack(next);
    else {
      setLocalStack(next);
      rememberStack(next);
    }
  };
  /** The WMS and WMTS overlays shown (ids of layers an Admin added). */
  const [overlays, setOverlays] = useState<ReadonlySet<string>>(rememberedOverlays);
  const attribution = useRef<AttributionControl | null>(null);
  const dark = useDark();
  /** The style the map draws now, so a theme change only reloads a basemap that has a dark design. */
  const drawn = useRef<string | null>(null);
  /** Whether the basemap drawn now is a dark one, so the project's layers are drawn for it. */
  const darkMap = dark && Boolean(basemap.darkStyleUrl);
  const darkMapNow = useRef(darkMap);
  darkMapNow.current = darkMap;

  useEffect(() => {
    if (!container.current) return;
    const first = themedBasemap(basemap, isDark());
    drawn.current = first.styleUrl;
    const map = createMap({
      container: container.current,
      style: first.styleUrl,
      center: [10, 50],
      zoom: 4,
      attributionControl: false,
      transformStyle: (_, next) => basemapStyle(first, next),
    });
    if (!map) {
      setNoMap(true);
      return;
    }
    attribution.current = new AttributionControl({ customAttribution: first.attribution });
    map.addControl(attribution.current);
    const el = document.createElement("div");
    el.className = "maplibregl-ctrl";
    map.addControl(new HostControl(el), "top-right");
    setHost(el);
    map.addControl(new NavigationControl(), "top-right");
    // The tools' own buttons (MapToolGroup) go in clusters under the zoom and north buttons.
    const tools = document.createElement("div");
    tools.className = "map-tools";
    map.addControl(new HostControl(tools), "top-right");
    setToolHost(map, tools);
    map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");
    let gone = false;
    void refreshServerBasemaps();
    map.on?.("load", () => {
      markBasemap(map);
      if (gone) return;
      setMap(map);
      ready.current?.(map);
    });
    // Tools add their layers as they open: the layer list orders, hides and fades the new ones too.
    // Once a frame at most: the list's own changes to the style fire this again.
    let queued = false;
    map.on?.("styledata", () => {
      applyMapTheme(map, darkMapNow.current);
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (!gone) setStyleVersion((n) => n + 1);
      });
    });
    return () => {
      gone = true;
      ready.current?.(null);
      setMap(null);
      setHost(null);
      setToolHost(map, null);
      map.remove();
    };
    // The map is made once; later basemap picks switch its style.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the map is made once; later basemap picks switch its style
  }, []);

  // The rows of the layer list follow what is on the map: worked out again when a tool adds or removes layers.
  const [styleVersion, setStyleVersion] = useState(0);
  const elements = project?.elements ?? NO_ELEMENTS;
  const overlayIds = availableOverlays()
    .map((l) => l.id)
    .join("\n");
  // Imagery basemaps (aerials; Esri once an Admin saved its key) are rows of the basemap group.
  const [serverVersion, setServerVersion] = useState(0);
  useEffect(() => onServerBasemaps(() => setServerVersion((n) => n + 1)), []);
  const activeNow = activePlugins();
  const imagery = useMemo(
    () => imageryBasemaps(activeNow),
    // `serverVersion` stands for what the API offers.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `serverVersion` stands for what the API offers
    [activeNow, serverVersion],
  );
  const imageryIds = imagery.map((b) => b.id).join("\n");
  // Other projects shown as layers, a row each.
  const projectIds = (project?.projects?.rows ?? []).map((r) => r.id).join("\n");
  const { rows, marks, base } = useMemo(
    () =>
      layerRows(
        map,
        elements,
        Boolean(project),
        overlayIds ? overlayIds.split("\n") : [],
        stack,
        imageryIds ? imageryIds.split("\n") : [],
        projectIds ? projectIds.split("\n") : [],
      ),
    // `styleVersion` stands for the map's layers.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `styleVersion` stands for the map's layers
    [map, elements, project, overlayIds, imageryIds, projectIds, stack, styleVersion],
  );
  const applyNow = useRef<() => void>(() => {});
  applyNow.current = () => {
    if (!map) return;
    try {
      applyStack(map, stack, rows, base);
    } catch {
      // The style is loading (a basemap switch): its load applies the list again.
    }
  };
  useEffect(() => applyNow.current(), [map, stack, rows, base, styleVersion]);

  const basemapNow = useRef(basemap);
  basemapNow.current = basemap;

  useEffect(() => {
    if (map) applyMapTheme(map, darkMap);
  }, [map, darkMap]);

  const stackNow = useRef(stack);
  stackNow.current = stack;
  // WMS and WMTS overlays: drawn when picked, also once the API offers them or the project's plugins change.
  useEffect(() => {
    if (!map) return;
    const draw = () => {
      try {
        applyOverlays(map, availableOverlays(), overlays, (id) => ({
          blend: blendOf(stackNow.current, `overlay:${id}`),
          opacity: opacityOf(stackNow.current, `overlay:${id}`),
        }));
      } catch {
        // The style is loading (a basemap switch): the switch's own load draws them.
      }
    };
    draw();
    map.on?.("style.load", draw);
    return () => void map.off?.("style.load", draw);
  }, [map, overlays, serverVersion, activeNow, stack.blend, stack.opacity]);
  // Imagery basemaps switched on in the basemap group, with the day picked for daily imagery.
  const shownImagery = imagery
    .filter((b) => isOn(stack, `base:${b.id}`))
    .map((b) => `${b.id}@${stack.day?.[`base:${b.id}`] ?? ""}`)
    .join("\n");
  useEffect(() => {
    if (!map) return;
    const draw = () => {
      const st = stackNow.current;
      const items = imagery.map((b) => {
        const day = st.day?.[`base:${b.id}`];
        const img = b.imagery!;
        return {
          // Another day is another source: its id changes, so the old day's layer is taken away.
          id: day ? `${b.id}@${day}` : b.id,
          tiles: imageryTiles({ ...b, ...(day ? { day } : {}) }),
          tileSize: img.tileSize,
          minzoom: img.minzoom,
          maxzoom: img.maxzoom,
          ...(img.bounds ? { bounds: img.bounds } : {}),
          attribution: imageryCredit(b),
        };
      });
      const shown = new Set(shownImagery ? shownImagery.split("\n").map((x) => x.replace(/@$/, "")) : []);
      try {
        applyBaseImagery(map, items, shown, (id) => {
          const row = `base:${id.replace(/@.*$/, "")}`;
          return { blend: blendOf(st, row), opacity: opacityOf(st, row) };
        });
      } catch {
        // The style is loading (a style switch): the switch's own load draws them.
      }
    };
    draw();
    map.on?.("style.load", draw);
    return () => void map.off?.("style.load", draw);
  }, [map, imagery, shownImagery, stack.blend, stack.opacity]);

  const pickOverlays = (ids: ReadonlySet<string>) => {
    setOverlays(ids);
    rememberOverlays(ids);
  };

  // Dark mode switched on or off: draw the map style's other design, if it has one.
  useEffect(() => {
    if (!map) return;
    const shown = themedBasemap(basemap, dark);
    if (shown.styleUrl === drawn.current) return;
    drawn.current = shown.styleUrl;
    switchBasemap(map, shown, () => applyNow.current());
    // Only the theme: picking a basemap switches it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the theme: picking a basemap switches it below
  }, [map, dark]);

  const pickBasemap = (b: Basemap, on: MapLibreMap | null = map) => {
    const now = basemapNow.current;
    if (b.id === now.id) return;
    // Now, not on the next render, so a second pick while the first style loads is not switched twice.
    basemapNow.current = b;
    setBasemap(b);
    rememberBasemap(b.id);
    if (!on) return;
    const shown = themedBasemap(b, dark);
    drawn.current = shown.styleUrl;
    switchBasemap(on, shown, () => applyNow.current());
    if (attribution.current) on.removeControl(attribution.current);
    attribution.current = new AttributionControl({ customAttribution: b.attribution });
    on.addControl(attribution.current);
  };

  // MapLibre's stylesheet sets `position: relative` on the map element and, being unlayered, beats
  // Tailwind's `absolute`; so the map fills an absolutely positioned wrapper instead.
  return (
    <div className={`absolute inset-0${darkMap ? " map-dark" : ""}`}>
      <div ref={container} className="h-full w-full" data-testid="map" />
      {noMap && <NoMapNotice />}
      {host &&
        createPortal(
          <MapControls
            map={map}
            basemap={basemap}
            onBasemap={(b) => pickBasemap(b)}
            layers={{
              rows,
              marks,
              base,
              imagery,
              stack,
              onStack,
              overlays,
              onOverlays: pickOverlays,
              legends,
              projects: project?.projects,
            }}
          />,
          host,
        )}
    </div>
  );
}
