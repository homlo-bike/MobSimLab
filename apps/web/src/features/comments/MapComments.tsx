import { CommentPinIcon } from "../../shell/icons";
import {
  type GeoJSONSource,
  type Map as MapLibreMap,
  type MapLayerMouseEvent,
  type MapMouseEvent,
  Marker,
} from "maplibre-gl";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import {
  type CommentObjectType,
  type CommentPoint,
  PLACED_TYPES,
  type ProjectComment,
  statusOf,
} from "./api";
import { ObjectComments, useProjectComments } from "./Comments";
import { useCommentFocus } from "./focus";
import { MapToolButton, MapToolGroup } from "../../map/MapTools";
import { MAP_CURSOR, setMapCursor, useCursorOwner, useMapCursor } from "../../map/mapCursor";
import { hitBox, TOUCH_HIT_PX } from "../../map/mapPress";
import { basemapLayers } from "../../map/mapLayers";

/** Map layer ids of the comments placed on the map (layerStack `element:comments`). */
export const MAP_COMMENT_LAYERS = ["cm-places", "cm-places-count"] as const;
const SOURCE = "cm-places";

/** What each kind of placed object is called. */
export const PLACED_KIND: Record<"map-pin" | "street" | "junction", MessageKey> = {
  "map-pin": "comments.kind.map-pin",
  street: "comments.kind.street",
  junction: "comments.kind.junction",
};

/**
 * Purpose: the id a junction's comments are kept by: its OSM node ids, smallest first, joined by commas, as many
 * as fit in an id (a big cluster of nodes keeps its smallest).
 */
export function junctionCommentId(nodes: readonly number[]): string {
  let out = "";
  for (const n of [...nodes].sort((a, b) => a - b)) {
    const next = out ? `${out},${n}` : String(n);
    if (next.length > 100) break;
    out = next;
  }
  return out;
}

const OPEN = "#f59e0b";
const CLOSED = "#94a3b8";
/** Purpose: whether a map layer is drawn only to be hit (a `-hit` layer, or one drawn fully see-through). */
function unseen(layer: { id: string; type: string; paint?: unknown }): boolean {
  if (layer.id.endsWith("-hit")) return true;
  const paint = (layer.paint ?? {}) as Record<string, unknown>;
  return paint[`${layer.type}-opacity`] === 0;
}

/** How far a press may move and still be a tap, px (MapLibre's own click tolerance). */
const TAP_TOLERANCE_PX = 3;
const STREET = "#1d4ed8";

/** One object placed on the map with comment threads: a map pin, a street or a junction. */
export interface PlacedObject {
  type: CommentObjectType;
  id: string;
  at: CommentPoint;
  /** The street's or junction's name, when kept. */
  label: string | null;
  /** The first comment of its oldest thread, for a pin's name. */
  first: string;
  /** Threads not resolved, dismissed or archived. */
  open: number;
}

/**
 * Purpose: the objects placed on the map that have threads not archived, one per object at the point of its oldest
 * thread. Inputs: the project's comments. Archived threads leave the map, as they leave their object.
 */
export function placedObjects(comments: readonly ProjectComment[]): PlacedObject[] {
  const out = new Map<string, PlacedObject>();
  for (const c of comments) {
    if (c.parentId || !c.at || !PLACED_TYPES.includes(c.objectType)) continue;
    const status = statusOf(c);
    if (status === "archived") continue;
    const k = `${c.objectType}:${c.objectId}`;
    const o = out.get(k) ?? {
      type: c.objectType,
      id: c.objectId,
      at: c.at,
      label: c.label ?? null,
      first: c.body,
      open: 0,
    };
    if (status === "open") o.open++;
    if (!o.label && c.label) o.label = c.label;
    out.set(k, o);
  }
  return [...out.values()];
}

/** Purpose: a short name of a pin from its first comment. */
export function pinName(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 48 ? `${line.slice(0, 47)}…` : line;
}

/** Purpose: the pin of a comment being written: drawn like an open pin on the map, and dragged to move it. */
function draftPinElement(label: string): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("aria-label", label);
  el.dataset.testid = "comment-pin-draft";
  Object.assign(el.style, {
    width: "20px",
    height: "20px",
    boxSizing: "border-box",
    borderRadius: "50%",
    background: OPEN,
    border: "3px solid #ffffff",
    boxShadow: "0 1px 4px rgba(0,0,0,.45)",
    cursor: "grab",
  });
  return el;
}

/** Space between a pin and its card, and between the card and the map's edges, px. */
const CARD_GAP_PX = 18;
const CARD_MARGIN_PX = 8;

/**
 * Purpose: where a pin's card goes on the map: beside the pin (after it, else before it), else under or over it,
 * kept inside the map.
 * Inputs: the pin on screen, the card's and the map's size (px).
 * Output: the card's top-left corner (px from the map's top-left).
 */
export function cardPlace(
  pin: { x: number; y: number },
  card: { w: number; h: number },
  view: { w: number; h: number },
): { left: number; top: number } {
  const m = CARD_MARGIN_PX;
  const g = CARD_GAP_PX;
  const fits = (left: number, top: number) =>
    left >= m && top >= m && left + card.w <= view.w - m && top + card.h <= view.h - m;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const top = clamp(pin.y - 28, m, view.h - m - card.h);
  const left = clamp(pin.x - card.w / 2, m, view.w - m - card.w);
  const tries: [number, number][] = [
    [pin.x + g, top],
    [pin.x - g - card.w, top],
    [left, pin.y + g],
    [left, pin.y - g - card.h],
  ];
  for (const [l, t] of tries) if (fits(l, t)) return { left: l, top: t };
  // Too small a map for the card beside the pin: under it, as far as the map lets it.
  return { left, top: clamp(pin.y + g, m, view.h - m - card.h) };
}

/** What the card on the map shows: a placed object's threads, or a new pin being written. */
type Card = { kind: "object"; type: CommentObjectType; id: string } | { kind: "new"; at: CommentPoint };

/**
 * Purpose: the comments placed on the map (map pins, streets and junctions), drawn as a layer
 * Map layers switches (`element:comments`), with a card to read and answer the threads of the one tapped, and for
 * those who may comment a button to drop a new pin. Viewers see the pins and read them. Renders nothing outside a
 * comments provider (the static viewer).
 * Side effects: adds and removes the `cm-` source and layers on the map and listens to its clicks.
 */
export function MapComments({
  map,
  visible,
  toolsTakeTaps = false,
}: {
  map: MapLibreMap | null;
  /** The Map layers switch: the markers show. */
  visible: boolean;
  /**
   * An editor's tools take the taps on the map (the Create tab): a tap on a marker opens it and is kept from
   * them, so it does not also add, pick or drop what the tool would there.
   */
  toolsTakeTaps?: boolean;
}) {
  const { t } = useI18n();
  const ctx = useProjectComments();
  const comments = ctx?.comments;
  const on = !!ctx;
  const placed = useMemo(() => placedObjects(comments ?? []), [comments]);
  const [card, setCard] = useState<Card | null>(null);
  const [placing, setPlacing] = useState(false);
  const placingNow = useRef(false);
  useEffect(() => {
    placingNow.current = placing;
  }, [placing]);
  const hoverOwner = useCursorOwner();

  const data = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: placed.map((o) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: o.at },
        properties: {
          type: o.type,
          id: o.id,
          open: o.open,
          count: o.open > 0 ? String(o.open) : "",
          color: o.open > 0 ? OPEN : CLOSED,
          stroke: o.type === "map-pin" ? "#ffffff" : STREET,
        },
      })),
    }),
    [placed],
  );

  // The markers, while switched on.
  useEffect(() => {
    if (!map || !visible || !on) return;
    if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: "geojson", data: data as never });
    else (map.getSource(SOURCE) as GeoJSONSource).setData(data as never);
    if (!map.getLayer("cm-places"))
      map.addLayer({
        id: "cm-places",
        type: "circle",
        source: SOURCE,
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 6, 16, 9],
          "circle-stroke-color": ["get", "stroke"],
          "circle-stroke-width": 2.5,
        },
      });
    if (!map.getLayer("cm-places-count"))
      map.addLayer({
        id: "cm-places-count",
        type: "symbol",
        source: SOURCE,
        layout: { "text-field": ["get", "count"], "text-size": 11, "text-allow-overlap": true },
        paint: { "text-color": "#111827" },
      });
  }, [map, visible, on, data]);
  useEffect(() => {
    if (!map || !visible || !on) return;
    return () => {
      for (const id of [...MAP_COMMENT_LAYERS].reverse()) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map, visible, on]);

  // Tap a marker to open its threads.
  useEffect(() => {
    if (!map || !visible || !on) return;
    const openProps = (p: Record<string, unknown> | null | undefined) => {
      if (p && typeof p.type === "string" && typeof p.id === "string")
        setCard({ kind: "object", type: p.type as CommentObjectType, id: p.id });
    };
    const enter = () => setMapCursor(map, hoverOwner, "hover", MAP_CURSOR.pointer);
    const leave = () => setMapCursor(map, hoverOwner, "hover", null);
    map.on("mouseenter", "cm-places", enter);
    map.on("mouseleave", "cm-places", leave);
    const off: (() => void)[] = [
      () => map.off("mouseenter", "cm-places", enter),
      () => map.off("mouseleave", "cm-places", leave),
      leave,
    ];
    if (!toolsTakeTaps) {
      const open = (e: MapLayerMouseEvent) => openProps(e.features?.[0]?.properties);
      map.on("click", "cm-places", open);
      off.push(() => map.off("click", "cm-places", open));
    } else {
      // The editors listen to every click on the map, and MapLibre tells its listeners in the order they came,
      // so a marker's own click listener could not keep a tap from them: the tool also acted under the marker.
      // So the tap is looked at on its way down to the map (capture, on the box around it) and, when a marker is
      // the topmost thing of the app's there, opens it and goes no further. A station or other tool feature drawn
      // above the marker keeps the tap, as it is what shows. A finger looks as far as the editors do (TOUCH_HIT_PX).
      // A press that moved the map (a pan) is no tap, as MapLibre counts it.
      const box = map.getContainer();
      const canvas = map.getCanvasContainer();
      let down: { x: number; y: number; touch: boolean } | null = null;
      const press = (e: PointerEvent) => {
        down = { x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" };
      };
      /** The marker a tap or double tap is on, or null when it is not (or something of the app's is above it). */
      const markerAt = (e: MouseEvent) => {
        const target = e.target;
        // Taps on the card, the map's buttons and markers drawn as page elements (handles, the new pin) are theirs.
        if (!(target instanceof Node) || !canvas.contains(target)) return null;
        if (target instanceof Element && target.closest(".maplibregl-marker")) return null;
        if (!map.getLayer("cm-places")) return null;
        const r = canvas.getBoundingClientRect();
        const touch = (e as PointerEvent).pointerType === "touch" || !!down?.touch;
        const [lo, hi] = hitBox(
          { point: { x: e.clientX - r.left, y: e.clientY - r.top } },
          touch ? TOUCH_HIT_PX : 0,
        );
        // Topmost first, leaving out the basemap's own layers (its station names are drawn over the project's)
        // and the editors' unseen hit layers (wide see-through corridors along street lines), which would hide
        // a pin that shows.
        const base = basemapLayers(map);
        const top = map
          .queryRenderedFeatures(touch ? [lo, hi] : lo)
          .find((f) => !base?.has(f.layer.id) && !unseen(f.layer));
        return top && (MAP_COMMENT_LAYERS as readonly string[]).includes(top.layer.id) ? top : null;
      };
      const tap = (e: MouseEvent) => {
        // While a pin is being dropped, the tap drops it, wherever it is.
        if (placingNow.current) return;
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= TAP_TOLERANCE_PX) return;
        const hit = markerAt(e);
        if (!hit) return;
        e.stopPropagation();
        openProps(hit.properties);
      };
      // A double tap on a marker opens it twice and is no double tap of the map's (zoom, or the end of a track).
      const doubleTap = (e: MouseEvent) => {
        if (markerAt(e)) e.stopPropagation();
      };
      box.addEventListener("pointerdown", press, true);
      box.addEventListener("click", tap, true);
      box.addEventListener("dblclick", doubleTap, true);
      off.push(() => {
        box.removeEventListener("pointerdown", press, true);
        box.removeEventListener("click", tap, true);
        box.removeEventListener("dblclick", doubleTap, true);
      });
    }
    return () => off.forEach((f) => f());
  }, [map, visible, toolsTakeTaps, on, hoverOwner]);

  // Dropping a pin: the next tap on the map says where.
  useEffect(() => {
    if (!map || !placing) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPlacing(false);
    window.addEventListener("keydown", esc);
    if (!toolsTakeTaps) {
      const drop = (e: MapMouseEvent) => {
        setCard({ kind: "new", at: [e.lngLat.lng, e.lngLat.lat] });
        setPlacing(false);
      };
      map.once("click", drop);
      return () => {
        map.off("click", drop);
        window.removeEventListener("keydown", esc);
      };
    }
    // The editors listen to every click on the map too, so a map click listener dropped the pin and the tool
    // also placed a station or a point there. The tap is taken on its way down to the map instead, as a tap on
    // a marker is (above), and goes no further. A press that moved the map (a pan) drops nothing.
    const box = map.getContainer();
    const canvas = map.getCanvasContainer();
    let down: { x: number; y: number } | null = null;
    const press = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
    };
    const drop = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Node) || !canvas.contains(target)) return;
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= TAP_TOLERANCE_PX) return;
      e.stopPropagation();
      const r = canvas.getBoundingClientRect();
      const ll = map.unproject([e.clientX - r.left, e.clientY - r.top]);
      setCard({ kind: "new", at: [ll.lng, ll.lat] });
      setPlacing(false);
    };
    box.addEventListener("pointerdown", press, true);
    box.addEventListener("click", drop, true);
    return () => {
      box.removeEventListener("pointerdown", press, true);
      box.removeEventListener("click", drop, true);
      window.removeEventListener("keydown", esc);
    };
  }, [map, placing, toolsTakeTaps]);
  useMapCursor(map, "pick", placing ? MAP_CURSOR.pin : null);

  // The pin being written stands on the map from the tap until its first comment is added, and can be dragged
  // to the exact place first.
  const newAt = card?.kind === "new" ? card.at : null;
  const hasNew = newAt !== null;
  const draft = useRef<Marker | null>(null);
  const pinLabel = t("comments.pin.new");
  useEffect(() => {
    if (!map || !hasNew) return;
    const m = new Marker({ element: draftPinElement(pinLabel), draggable: true });
    m.on("dragend", () => {
      const ll = m.getLngLat();
      setCard((c) => (c?.kind === "new" ? { kind: "new", at: [ll.lng, ll.lat] } : c));
    });
    draft.current = m;
    return () => {
      m.remove();
      draft.current = null;
    };
  }, [map, hasNew, pinLabel]);
  useEffect(() => {
    if (map && newAt) draft.current?.setLngLat(newAt).addTo(map);
  }, [map, newAt]);

  // The console's Comments tab asks to open a pin or street (it flies the map there itself).
  const { focus, done } = useCommentFocus(PLACED_TYPES);
  useEffect(() => {
    if (!focus || !on) return;
    setCard({ kind: "object", type: focus.type, id: focus.id });
    done(focus.n);
  }, [focus, done, on]);

  // The card stands beside its pin and follows it as the map moves.
  const cardAt =
    card?.kind === "new"
      ? card.at
      : card
        ? (placed.find((o) => o.type === card.type && o.id === card.id)?.at ?? null)
        : null;
  const cardRef = useRef<HTMLElement | null>(null);
  const [cardPos, setCardPos] = useState<{ left: number; top: number } | null>(null);
  const [cardWidth, setCardWidth] = useState<number | undefined>(undefined);
  const placeCard = useCallback(() => {
    const el = cardRef.current;
    const box = map?.getContainer?.()?.getBoundingClientRect?.();
    if (!map || !el || !cardAt || !box || !box.width || !map.project) return setCardPos(null);
    const w = Math.min(352, box.width - 2 * CARD_MARGIN_PX);
    const p = map.project(cardAt);
    const at = cardPlace({ x: p.x, y: p.y }, { w, h: el.offsetHeight }, { w: box.width, h: box.height });
    // The card is placed from the box it sits in (under the map's own corner).
    const base = el.offsetParent?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    setCardWidth(w);
    setCardPos({ left: box.left - base.left + at.left, top: box.top - base.top + at.top });
  }, [map, cardAt]);
  useLayoutEffect(() => {
    if (!map || !cardAt) return;
    placeCard();
    const el = cardRef.current;
    const seen = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => placeCard()) : null;
    if (el) seen?.observe(el);
    map.on("move", placeCard);
    map.on("resize", placeCard);
    window.addEventListener("resize", placeCard);
    return () => {
      seen?.disconnect();
      map.off("move", placeCard);
      map.off("resize", placeCard);
      window.removeEventListener("resize", placeCard);
    };
  }, [map, cardAt, placeCard]);

  // The card closes with Escape, or a tap on the map away from it (not while a comment is half written there).
  const cardShown = !!card;
  useEffect(() => {
    if (!cardShown) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setCard(null);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [cardShown]);
  useEffect(() => {
    if (!map || !cardShown || placing) return;
    const away = (e: MapMouseEvent & { features?: unknown[] }) => {
      // A tap on another marker opens that one instead.
      const onMarker =
        (e.features?.length ?? 0) > 0 ||
        (map.getLayer("cm-places") && e.point && map.queryRenderedFeatures
          ? map.queryRenderedFeatures(e.point, { layers: ["cm-places"] }).length > 0
          : false);
      if (onMarker) return;
      const typing = [...(cardRef.current?.querySelectorAll("textarea") ?? [])].some(
        (x) => x.value.trim() !== "",
      );
      if (!typing) setCard(null);
    };
    map.on("click", away);
    return () => {
      map.off("click", away);
    };
  }, [map, cardShown, placing]);

  if (!ctx) return null;
  const shown = card?.kind === "object" ? placed.find((o) => o.type === card.type && o.id === card.id) : null;
  // A pin whose threads were all deleted or archived leaves the map, and its card closes.
  const cardOpen = card?.kind === "new" || !!shown;
  const title =
    card?.kind === "new"
      ? t("comments.pin.new")
      : shown
        ? shown.type === "map-pin"
          ? pinName(shown.first) || t(PLACED_KIND["map-pin"])
          : (shown.label ?? t(PLACED_KIND[shown.type as keyof typeof PLACED_KIND]))
        : "";

  return (
    <>
      {cardOpen && (
        <section
          ref={cardRef}
          aria-label={title}
          data-testid="comment-card"
          style={
            cardPos
              ? { left: cardPos.left, top: cardPos.top, right: "auto", bottom: "auto", width: cardWidth }
              : undefined
          }
          className="pointer-events-auto absolute start-2 bottom-9 z-20 flex max-h-[50vh] w-[min(22rem,calc(100%-1rem))] flex-col gap-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-lg"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <h3 className="bidi-name truncate font-semibold">{title}</h3>
              {shown && (
                <p className="text-xs text-slate-500">
                  {t(PLACED_KIND[shown.type as keyof typeof PLACED_KIND])}
                </p>
              )}
            </div>
            <button
              type="button"
              className="icon-btn -mt-1 -me-1"
              aria-label={t("comments.pin.close")}
              onClick={() => setCard(null)}
            >
              ✕
            </button>
          </div>
          {card?.kind === "new" ? (
            <ObjectComments
              type="map-pin"
              id="new"
              place={{ at: card.at }}
              onAdded={(c) => setCard({ kind: "object", type: "map-pin", id: c.objectId })}
            />
          ) : shown ? (
            <ObjectComments
              type={shown.type}
              id={shown.id}
              place={{ at: shown.at, ...(shown.label ? { label: shown.label } : {}) }}
            />
          ) : null}
        </section>
      )}
      {/* Dropping a pin is an icon button under the map's zoom and north buttons. */}
      {ctx.canComment && (
        <MapToolGroup map={map} label={t("comments.title")} order={90}>
          <MapToolButton
            label={placing ? t("comments.pin.placing") : t("comments.pin.add")}
            icon={<CommentPinIcon size={17} />}
            pressed={placing}
            testId="comment-pin"
            onClick={() => setPlacing((p) => !p)}
          />
        </MapToolGroup>
      )}
    </>
  );
}
