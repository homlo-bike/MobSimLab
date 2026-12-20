import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { type Dispatch, type MutableRefObject, type SetStateAction, useEffect, useMemo, useRef } from "react";
import { autoLeads, type LeadRule, type LocalConnection, update } from "./doc";
import { handleElement } from "./editorDom";
import { type DraggingRef, draftLevel, type LatestRef, type Selection } from "./editorState";
import { showConnections } from "./mapLayers";
import { joinAtFreeEnds, type TrackEnd } from "./trackEnds";
import { mergeAt, mergeAtFreeEnds, mergeTurnout, withoutMerges } from "./merges";
import type { RailEditorEngine } from "./editorEngine";
import type { Anchor, ConnectionView, Network, RailView, Track } from "./types";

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
  const handleKey = handles
    .map((h) => ("track" in h ? `${h.track}:${h.kind}:${h.index}` : `r${h.station}`))
    .join("|");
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
      const key = "track" in h ? `${h.track}:${h.kind}:${h.index}` : `r${h.station}`;
      const picked = latest.current.sel;
      const el = handleElement(
        h.kind,
        "track" in h &&
          ((h.kind === "pi" && picked?.pi === h.index) ||
            ((h.kind === "start" || h.kind === "end") && picked?.end === h.kind)),
      );
      const m = new Marker({ element: el, draggable: true }).setLngLat(h.lonlat).addTo(map);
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
          const c = connLocal(h.kind === "lead_start" ? t.start : (t.end ?? t.start));
          if (c) {
            const v = Math.max(5, (at[0] - c.p[0]) * c.dir[0] + (at[1] - c.p[1]) * c.dir[1]);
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
      const key = "track" in h ? `${h.track}:${h.kind}:${h.index}` : `r${h.station}`;
      const m = markers.current.get(key);
      if (m && !m.isDraggable?.()) continue;
      if (m && !(m as unknown as { _isDragging?: boolean })._isDragging) m.setLngLat(h.lonlat);
    }
  }, [handles]);
}
