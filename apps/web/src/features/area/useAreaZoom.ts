import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { onLiveChange } from "../../collab/live";
import { useI18n } from "../../i18n/i18n";
import { usePublishJob } from "../../shell/jobs";
import type { AreaView } from "./api";
import { AREA_CHANGED, drawAreaLayer } from "./areaLayer";
import type { Bbox } from "./drawnBox";

/** Closest zoom when opening on the drawing, so a single stop or depot still shows its surroundings. */
const DRAWN_MAX_ZOOM = 15;

/**
 * Purpose: put the map on the project's area (the polygons drawn for it) when a
 * project opens on a map, unless something moved the map first: a tool framing its drawing, or the
 * planner. A project without an area (opened from a file without map data, or never given one) opens on the box
 * round its drawing instead. Runs again for a new map (another tab) or another project.
 * Inputs: the map, the project id, how to read its area and how to read the box round its drawing (each `null`
 * when it cannot be read).
 * Output: the area as last read (its countries too), or null before.
 * Side effects: reads the area from the server, and again when it is saved (`notifyAreaChanged`) or the server
 * says it changed (an automatic area worked out again after the drawing changed); draws its edges as the Project
 * area layer (areaLayer.ts); moves the map once. While an automatic area waits for its update, the bar at the
 * bottom says so.
 */
export function useAreaZoom(
  map: MapLibreMap | null,
  projectId: string,
  load: ((projectId: string) => Promise<AreaView>) | null,
  drawn: ((projectId: string) => Promise<Bbox | null>) | null = null,
): AreaView | null {
  const loadNow = useRef(load);
  loadNow.current = load;
  const drawnNow = useRef(drawn);
  drawnNow.current = drawn;
  const [area, setArea] = useState<{ projectId: string; view: AreaView } | null>(null);
  useEffect(() => {
    const read = loadNow.current;
    if (!map || !read) return;
    let moved = false;
    let live = true;
    // A move of the map's own (it resized: the phone layout or the static viewer settling while the project
    // loads) is not the planner or a tool moving it, so the fit still happens, and is made again to the new size.
    let moving = false;
    let resized = false;
    let fitting = false;
    let lastFit: (() => void) | null = null;
    const onMoveStart = () => {
      moving = true;
      resized = false;
    };
    const onResize = () => {
      resized = true;
    };
    const onMoveEnd = () => {
      const own = resized || fitting;
      moving = false;
      resized = false;
      if (!own) moved = true;
      else if (!fitting && !moved) lastFit?.();
    };
    /** Whether the planner or a tool moved the map, or is moving it now. */
    const movedByOthers = () => moved || (moving && !resized && !fitting);
    map.on?.("movestart", onMoveStart);
    map.on?.("resize", onResize);
    map.on?.("moveend", onMoveEnd);
    const draw = (a: AreaView) => {
      const go = () => drawAreaLayer(map, a.polygons ?? []);
      if (typeof map.isStyleLoaded !== "function" || map.isStyleLoaded()) go();
      else map.once?.("load", go);
    };
    const reload = () => {
      read(projectId)
        .then((a) => {
          if (!live) return;
          setArea({ projectId, view: a });
          draw(a);
        })
        .catch(() => {});
    };
    window.addEventListener(AREA_CHANGED, reload);
    const stopLive = onLiveChange("area", reload);
    const fit = (b: Bbox | null, maxZoom?: number) => {
      if (!live || movedByOthers() || !b) return;
      lastFit = () => {
        fitting = true;
        try {
          map.fitBounds(
            [
              [b[0], b[1]],
              [b[2], b[3]],
            ],
            { padding: 40, duration: 0, ...(maxZoom === undefined ? {} : { maxZoom }) },
          );
        } finally {
          fitting = false;
        }
      };
      lastFit();
    };
    // Without an area (or when it cannot be read: the static viewer has none), the box round the drawing.
    const fallback = () => {
      const box = drawnNow.current;
      if (!live || movedByOthers() || !box) return;
      box(projectId)
        .then((b) => fit(b, DRAWN_MAX_ZOOM))
        .catch(() => {});
    };
    read(projectId)
      .then((a) => {
        if (live) {
          setArea({ projectId, view: a });
          draw(a);
        }
        if (a.bbox) fit(a.bbox);
        else fallback();
      }, fallback)
      .catch(() => {});
    return () => {
      live = false;
      map.off?.("movestart", onMoveStart);
      map.off?.("resize", onResize);
      map.off?.("moveend", onMoveEnd);
      window.removeEventListener(AREA_CHANGED, reload);
      stopLive();
    };
  }, [map, projectId]);
  const view = area?.projectId === projectId ? area.view : null;
  const { t } = useI18n();
  usePublishJob(
    view?.mode === "auto" && view.updating
      ? { label: t("aw.updating"), step: t("aw.updatingStep"), overall: null }
      : null,
    "project-area",
  );
  return view;
}
