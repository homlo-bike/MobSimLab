import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { type Dispatch, type MutableRefObject, type SetStateAction, useEffect, useMemo, useRef } from "react";
import { autoLeads, leadRoom, type LeadRule, type LocalConnection, update } from "./doc";
import {
  gripOffset,
  handleElement,
  setGripAngle,
  setGripKind,
  setGripLabel,
  stationGripElement,
} from "./editorDom";
import { type DraggingRef, draftLevel, type LatestRef, type Selection } from "./editorState";
import { showConnections } from "./mapLayers";
import { joinAtFreeEnds, type TrackEnd } from "./trackEnds";
import { mergeAt, mergeAtFreeEnds, mergeTurnout, withoutMerges } from "./merges";
import type { RailEditorEngine } from "./editorEngine";
import {
  bendRadius,
  endTurnDeg,
  GRIP_OFFSET_M,
  sagittaOf,
  stationLocal,
  taperRadius,
  withEnd,
} from "./stationShape";
import { tNow } from "../../i18n/i18n";
import type { Anchor, ConnectionView, HandleView, LonLat, Network, RailView, Track } from "./types";

/** Purpose: the marker key of a handle (a station grip by station, kind and end). */
function keyOf(h: HandleView) {
  // An end grip keeps its key when its end switches shape, so a drag that tapers the end goes on.
  if ("end" in h) return `s${h.station}:end:${h.end}`;
  return "track" in h ? `${h.track}:${h.kind}:${h.index}` : `s${h.station}:${h.kind}`;
}

/** How far past its end an end grip sits, m (engine `view.rs`). */
const END_GRIP_M = 10;

/**
 * Purpose: edit handles for the selected track (points, leads, free ends) and station (rotation),
 * as draggable map markers. Side effects: adds markers to the map while something is selected.
 */
export function useEditHandles({
  map,
  engine,
  view,
  sel,
  latest,
  dragging,
  hold,
  setDoc,
  setSel,
  connLocal,
  connectionAt,
  trackEndAt,
  minLead,
}: {
  map: MapLibreMap | null;
  engine: MutableRefObject<RailEditorEngine | null>;
  view: RailView | null;
  sel: Selection | null;
  latest: LatestRef;
  dragging: DraggingRef;
  /** Holds the drawing back while a handle is dragged, so the drag is one change to undo. */
  hold: (on: boolean) => void;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  setSel: Dispatch<SetStateAction<Selection | null>>;
  connLocal: (a: Anchor) => LocalConnection | null;
  connectionAt: (pt: { x: number; y: number }, wantTracks: number | null) => ConnectionView | null;
  trackEndAt: (pt: { x: number; y: number }, wantTracks: number | null) => TrackEnd | null;
  minLead: number | LeadRule;
}) {
  const handles = useMemo(
    () => (view?.handles ?? []).filter((h) => ("track" in h ? sel?.id === h.track : sel?.id === h.station)),
    [view, sel],
  );
  const handleKey = handles.map(keyOf).join("|");
  // The map, for its bearing when the shape grips turn (the grips' own effect runs on handle changes only).
  const mapRef = useRef(map);
  mapRef.current = map;
  const markers = useRef(new Map<string, Marker>());
  // Whether Shift is held while a handle is dragged (rotation snaps to 15°).
  const shiftHeld = useRef(false);
  useEffect(() => {
    const on = (ev: KeyboardEvent) => (shiftHeld.current = ev.shiftKey);
    window.addEventListener("keydown", on);
    window.addEventListener("keyup", on);
    return () => {
      window.removeEventListener("keydown", on);
      window.removeEventListener("keyup", on);
    };
  }, []);
  useEffect(() => {
    if (!map) return;
    const made = new Map<string, Marker>();
    const hs =
      latest.current.view?.handles.filter((h) =>
        "track" in h ? latest.current.sel?.id === h.track : latest.current.sel?.id === h.station,
      ) ?? [];
    let frame = 0;
    for (const h of hs) {
      const key = keyOf(h);
      const picked = latest.current.sel;
      let el: HTMLElement;
      let offset: [number, number] = [0, 0];
      if ("station" in h && h.kind !== "rotate") {
        const angle = gripAngle(h, latest.current, map.getBearing());
        el = stationGripElement(h.kind, angle);
        offset = gripOffset(h.kind, angle);
      } else
        el = handleElement(
          h.kind,
          "track" in h &&
            ((h.kind === "pi" && picked?.pi === h.index) ||
              ((h.kind === "start" || h.kind === "end") && picked?.end === h.kind)),
        );
      const m = new Marker({ element: el, draggable: true, offset }).setLngLat(h.lonlat).addTo(map);
      // A drag of an end grip sets the taper length. A tap does nothing: a press that moved under the map's click
      // tolerance used to switch the end to the automatic taper, which sent the grip far ahead of the pointer, off
      // the map at a long station (Homlo, 22 Dec 2026). Parallel or tapered is switched in the station panel.
      // The bend at the platform ends when a drag of the bend grip started, m.
      let bendFrom = 0;
      if ("station" in h && h.kind === "bend")
        el.addEventListener("dblclick", (ev) => {
          ev.stopPropagation();
          setDoc((d) => d && update(d, "stations", h.station, (x) => ({ ...x, curve_radius_m: undefined })));
        });
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (!("track" in h)) return;
        if (h.kind === "pi" && h.index !== null) setSel({ id: h.track, pi: h.index });
        // A free end is the track's first or last point: picked like the others, for its level (Homlo).
        else if (h.kind === "start" || h.kind === "end") setSel({ id: h.track, end: h.kind });
      });
      const apply = (final: boolean) => {
        const s = latest.current;
        const e = engine.current;
        if (!s.doc || !e) return;
        const { lng, lat: la } = m.getLngLat();
        const at = e.toLocal(s.doc.origin, [lng, la]);
        if ("station" in h) {
          const st = s.doc.stations.find((x) => x.id === h.station);
          if (!st) return;
          const shape = s.view?.stations.find((x) => x.id === h.station)?.shape;
          if (h.kind === "bend") {
            if (!shape) return;
            // Dragging the grip away from the station bows the middle out that way: the sagitta at the
            // platform ends follows the pointer, from the curve the drag started on.
            const n = stationLocal(st, null, at)[1];
            const rest = -(shape.half_width_m + GRIP_OFFSET_M);
            const r = bendRadius(bendFrom + (rest - n), st.platform_length_m, shape, shiftHeld.current);
            const tight = r !== null && Math.abs(r) - shape.inner_offset_m < shape.platform_min_radius_m;
            setGripLabel(
              el,
              final
                ? null
                : r === null
                  ? tNow("rail.straight")
                  : tNow("rail.grip.radius", { radius: Math.abs(r) }),
              tight,
            );
            setDoc(
              (d) => d && update(d, "stations", h.station, (x) => ({ ...x, curve_radius_m: r ?? undefined })),
            );
            return;
          }
          if ("end" in h) {
            if (!shape?.can_taper) return;
            const sg = h.end === 1 ? 1 : -1;
            const a = stationLocal(st, shape.curve_radius_m, at)[0];
            let past = Math.max(0, sg * a - END_GRIP_M - st.platform_length_m / 2);
            past = shiftHeld.current ? Math.round(past / 5) * 5 : Math.round(past);
            const tight = taperRadius(past, shape) < shape.recommended_radius_m - 0.5;
            setGripLabel(el, final ? null : tNow("rail.grip.taper", { length: past }), tight);
            const end = h.end;
            setDoc(
              (d) =>
                d &&
                update(d, "stations", h.station, (x) =>
                  withEnd(x, end, { taper: true, taper_length_m: past }),
                ),
            );
            return;
          }
          const raw = (Math.atan2(at[1] - st.y, at[0] - st.x) * 180) / Math.PI - 90;
          // Shift snaps to 15° steps.
          const deg = shiftHeld.current ? Math.round(raw / 15) * 15 : Math.round(raw);
          setDoc(
            (d) =>
              d &&
              update(d, "stations", h.station, (x) => ({ ...x, rotation_deg: ((deg % 360) + 360) % 360 })),
          );
          return;
        }
        const t = s.doc.tracks.find((x) => x.id === h.track);
        if (!t) return;
        let next: Track = t;
        if (h.kind === "pi" && h.index !== null)
          next = { ...t, points: t.points.map((p, i) => (i === h.index ? { ...p, x: at[0], y: at[1] } : p)) };
        else if (h.kind === "lead_start" || h.kind === "lead_end") {
          // Measured from the station: along the lead's straight, plus the easing out of a curved station.
          const c =
            leadFrom(h, e, s.doc.origin) ?? connLocal(h.kind === "lead_start" ? t.start : (t.end ?? t.start));
          if (c) {
            const eased = "lead_from_m" in h ? (h.lead_from_m ?? 0) : 0;
            const which = h.kind === "lead_start" ? "start" : "end";
            const room = leadRoom(t, which, c, (a) => connLocal(a)?.p ?? null);
            const asked = eased + (at[0] - c.p[0]) * c.dir[0] + (at[1] - c.p[1]) * c.dir[1];
            const v = Math.max(5, room === null ? asked : Math.min(asked, eased + room));
            next = h.kind === "lead_start" ? { ...t, lead_start_m: v } : { ...t, lead_end_m: v };
          }
        } else if (h.kind === "end" || h.kind === "start") {
          const pt = map.project([lng, la]);
          const conn = final ? connectionAt(pt, t.tracks) : null;
          // Another track's free end (not this track's own other end).
          const te = final && !conn ? trackEndAt(pt, t.tracks) : null;
          const end = te && te.track !== t.id ? te : null;
          const a: Anchor = conn
            ? conn.anchor
            : end
              ? { type: "free", x: end.x, y: end.y, level: end.level }
              : { type: "free", x: at[0], y: at[1], level: draftLevel(t) };
          next = h.kind === "end" ? { ...t, end: a } : { ...t, start: a };
          // An end joined to a station has no room for a merge: it goes, its single track ending where it was.
          if (final && conn && mergeAt(s.doc, t.id, h.kind === "end" ? "end" : "start")) {
            const which = h.kind === "end" ? "end" : "start";
            setDoc((d) => d && update(withoutMerges(d, t.id, which), "tracks", t.id, () => next));
            return;
          }
          if (conn) next = autoLeads(next, connLocal(next.start), connLocal(conn.anchor), null, minLead);
          if (end) {
            setSel(null);
            // With the other number of tracks, the two meet in a merge.
            setDoc((d) => {
              if (!d) return d;
              const [joined, id] = joinAtFreeEnds(
                update(d, "tracks", t.id, () => next),
                t.id,
                {
                  anchorAt: (x) => connLocal(x)?.p ?? null,
                  radiusM: s.view?.params.recommended_radius_m ?? 0,
                },
              );
              return mergeAtFreeEnds(joined, id, (x) => mergeTurnout(s.view, x, joined));
            });
            return;
          }
        }
        setDoc((d) => d && update(d, "tracks", t.id, () => next));
      };
      m.on("dragstart", () => {
        hold(true);
        if ("station" in h) {
          // From the built radius, which the engine may have clamped, so the drag starts where the grip is.
          const st = latest.current.doc?.stations.find((x) => x.id === h.station);
          const built = latest.current.view?.stations.find((x) => x.id === h.station)?.shape;
          bendFrom = sagittaOf(built ? built.curve_radius_m : st?.curve_radius_m, st?.platform_length_m ?? 0);
        }
        if (h.kind === "end" || h.kind === "start") {
          dragging.current = { kind: "end" };
          showConnections(map, true);
        }
      });
      m.on("drag", () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => apply(false));
      });
      m.on("dragend", () => {
        cancelAnimationFrame(frame);
        apply(true);
        hold(false);
        if (dragging.current?.kind === "end") {
          dragging.current = null;
          showConnections(map, latest.current.tool === "track");
        }
      });
      made.set(key, m);
    }
    markers.current = made;
    return () => {
      cancelAnimationFrame(frame);
      made.forEach((m) => m.remove());
    };
  }, [
    map,
    hold,
    handleKey,
    sel?.pi,
    sel?.end,
    connLocal,
    connectionAt,
    trackEndAt,
    minLead,
    // Refs and state setters: always the same.
    dragging,
    engine,
    latest,
    setDoc,
    setSel,
  ]);
  // Keep handles on the fitted geometry while not being dragged.
  useEffect(() => {
    for (const h of handles) {
      const key = keyOf(h);
      const m = markers.current.get(key);
      if (m && "end" in h) setGripKind(m.getElement(), h.kind);
      // The shape grips turn and stand out with the station, also while it is rotated or bent.
      if (m && "station" in h && h.kind !== "rotate") {
        const angle = gripAngle(h, latest.current, mapRef.current?.getBearing() ?? 0);
        setGripAngle(m.getElement(), angle);
        m.setOffset(gripOffset(h.kind, angle));
      }
      if (m && !m.isDraggable?.()) continue;
      if (m && !(m as unknown as { _isDragging?: boolean })._isDragging) m.setLngLat(h.lonlat);
    }
  }, [handles, latest]);
}

/**
 * Purpose: the screen angle of a shape grip's symbol (degrees, clockwise from right): an end grip points out of
 * its end, the bend grip along the station; both turn with the station, its curve and the map.
 * Inputs: the handle, the drawing and its view, the map's bearing.
 */
function gripAngle(
  h: HandleView,
  at: { doc: Network | null; view: RailView | null },
  bearing: number,
): number {
  if (!("station" in h)) return 0;
  const st = at.doc?.stations.find((x) => x.id === h.station);
  const shape = at.view?.stations.find((x) => x.id === h.station)?.shape;
  if (h.kind === "bend") return -(st?.rotation_deg ?? 0) - bearing;
  const end = "end" in h ? h.end : 1;
  return -((st?.rotation_deg ?? 0) + endTurnDeg(shape, end) + (end === 0 ? 180 : 0)) - bearing;
}

/**
 * Purpose: where a lead handle's lead starts and its direction, in local metres, from the engine's lead start
 * and the handle's position. Output: null when the view gives no lead start (older engine).
 */
function leadFrom(
  h: HandleView,
  e: { toLocal: (origin: LonLat, ll: LonLat) => [number, number] },
  origin: LonLat,
): { p: [number, number]; dir: [number, number] } | null {
  if (!("track" in h) || !h.lead_from) return null;
  const p = e.toLocal(origin, h.lead_from);
  const q = e.toLocal(origin, h.lonlat);
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (len < 1e-6) return null;
  return { p, dir: [(q[0] - p[0]) / len, (q[1] - p[1]) / len] };
}
