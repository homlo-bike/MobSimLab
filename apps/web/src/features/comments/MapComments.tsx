import { CommentPinIcon } from "../../shell/icons";
import {
  type GeoJSONSource,
  type Map as MapLibreMap,
  type MapLayerMouseEvent,
  type MapMouseEvent,
  Marker,
} from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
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
  clickable = true,
}: {
  map: MapLibreMap | null;
  /** The Map layers switch: the markers show. */
  visible: boolean;
  /** Tapping a marker opens it (off where a tool on the map takes the taps). */
  clickable?: boolean;
}) {
  const { t } = useI18n();
  const ctx = useProjectComments();
  const comments = ctx?.comments;
  const on = !!ctx;
  const placed = useMemo(() => placedObjects(comments ?? []), [comments]);
  const [card, setCard] = useState<Card | null>(null);
  const [placing, setPlacing] = useState(false);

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
    if (!map || !visible || !clickable || !on) return;
    const open = (e: MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties;
      if (p && typeof p.type === "string" && typeof p.id === "string")
        setCard({ kind: "object", type: p.type as CommentObjectType, id: p.id });
    };
    const enter = () => (map.getCanvas().style.cursor = "pointer");
    const leave = () => (map.getCanvas().style.cursor = "");
    map.on("click", "cm-places", open);
    map.on("mouseenter", "cm-places", enter);
    map.on("mouseleave", "cm-places", leave);
    return () => {
      map.off("click", "cm-places", open);
      map.off("mouseenter", "cm-places", enter);
      map.off("mouseleave", "cm-places", leave);
    };
  }, [map, visible, clickable, on]);

  // Dropping a pin: the next tap on the map says where.
  useEffect(() => {
    if (!map || !placing) return;
    const canvas = map.getCanvas();
    canvas.style.cursor = "crosshair";
    const drop = (e: MapMouseEvent) => {
      setCard({ kind: "new", at: [e.lngLat.lng, e.lngLat.lat] });
      setPlacing(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPlacing(false);
    map.once("click", drop);
    window.addEventListener("keydown", esc);
    return () => {
      map.off("click", drop);
      window.removeEventListener("keydown", esc);
      canvas.style.cursor = "";
    };
  }, [map, placing]);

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
    <div className="pointer-events-none absolute start-2 bottom-9 z-10 flex w-[min(22rem,calc(100%-1rem))] flex-col items-start gap-2">
      {cardOpen && (
        <section
          aria-label={title}
          className="pointer-events-auto flex max-h-[50vh] w-full flex-col gap-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-lg"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <h3 className="truncate font-semibold">{title}</h3>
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
    </div>
  );
}
