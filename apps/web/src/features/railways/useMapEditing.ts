import { type MapMouseEvent } from "maplibre-gl";
import { useEffect } from "react";
import { useShiftClickSelect } from "../../map/shiftClick";
import { tNow } from "../../i18n/i18n";
import { autoLeads, insertPoint, kindOf, pickElement, update, updateChangeover, updateSignal } from "./doc";
import { draftLevel, sigs } from "./editorState";
import { HIT_LAYERS } from "./mapLayers";
import type { LonLat, Track } from "./types";
import { branching } from "./editorState";
import { turnoutToward } from "./turnoutFollow";
import type { ClickContext, ClickState, MapEditingOptions } from "./map-clicks/context";
import { elementClicks } from "./map-clicks/elementClicks";
import { lineClick } from "./map-clicks/lineClick";
import { MISSED_END_PX, trackClicks } from "./map-clicks/trackClicks";
import { stationClick } from "./map-clicks/stationClick";

/** How far apart the clicks of a double-click may land, px (a hand moves a little between them). */
const DOUBLE_CLICK_PX = 6;

/**
 * Purpose: the editor's map clicks, double-clicks and drags: placing stations, drawing tracks,
 * placing switches and signals, picking a service line's stops, selecting and moving elements.
 * Side effects: registers handlers on the map while mounted.
 */
export function useMapEditing({
  map,
  engine,
  latest,
  dragging,
  hold,
  say,
  setDoc,
  setSel,
  setTool,
  setNote,
  setDraft,
  setCursor,
  connectionAt,
  showHint,
  stationEndNear,
  trackEndAt,
  connLocal,
  finishDraft,
  pendingStub,
  startDraft,
  minLead,
  pxToM,
  showIssues,
  branchOf,
  pendingTurnout,
  editTracks,
  local,
}: MapEditingOptions) {
  // Shift-click adds tracks and stations to the selection, so box zoom must not take Shift.
  useShiftClickSelect(map);
  useEffect(() => {
    if (!map) return;
    // What the clicks of each tool work with (map-clicks/).
    const clicks: ClickContext = {
      map,
      engine,
      latest,
      say,
      setDoc,
      setSel,
      setTool,
      setNote,
      pxToM,
      local,
      startDraft,
      branchOf,
      pendingTurnout,
      trackEndAt,
      showIssues,
      editTracks,
      setDraft,
      setCursor,
      connectionAt,
      stationEndNear,
      connLocal,
      finishDraft,
      pendingStub,
      minLead,
    };
    // Turnouts, crossovers, changeovers, signals, splits and picks (map-clicks/elementClicks.ts).
    const elements = elementClicks(clicks);
    const { placeSwitch } = elements;
    // The Track tool (map-clicks/trackClicks.ts).
    const tracks = trackClicks(clicks, placeSwitch);
    const { comesFrom, faced, askSnap, onMapMove } = tracks;
    const onClick = (ev: MapMouseEvent) => {
      const s = latest.current;
      const e = engine.current;
      if (!e || !s.doc) return;
      const ll: LonLat = [ev.lngLat.lng, ev.lngLat.lat];
      const at = e.toLocal(s.doc.origin, ll);
      if (s.tool === "line") return lineClick(clicks, ev, s as ClickState, e);
      if (s.tool === "station") {
        stationClick(clicks, s as ClickState, e, ll, at);
      } else if (s.tool === "track") {
        tracks.trackClick(ev, s as ClickState, e, ll, at);
      } else if (s.tool === "turnout" || s.tool === "crossover") {
        placeSwitch(e, ll, s.tool === "crossover");
      } else if (s.tool === "changeover") {
        elements.changeoverClick(ev, s as ClickState);
      } else if (s.tool === "signal") {
        elements.signalClick(e, ll);
      } else if (s.tool === "split") {
        elements.splitClick(s as ClickState, e, ll);
      } else if (s.tool === "select") {
        elements.selectClick(ev, s as ClickState);
      }
    };
    const onDbl = (ev: MapMouseEvent) => {
      const s = latest.current;
      if (s.tool !== "track" || !s.draft || !s.doc || !engine.current) return;
      ev.preventDefault();
      // The double-click's clicks each added a point where the track ends: drop them all, the end takes their
      // place. A point left under the end was grabbed instead of it, so the end could not be dragged (Syria
      // test, bug 41).
      const dr = s.draft;
      const at = engine.current.toLocal(s.doc.origin, [ev.lngLat.lng, ev.lngLat.lat]);
      const near = pxToM(DOUBLE_CLICK_PX);
      const pts = [...dr.points];
      while (pts.length && Math.hypot(pts[pts.length - 1]!.x - at[0], pts[pts.length - 1]!.y - at[1]) <= near)
        pts.pop();
      latest.current.draft = { ...dr, points: pts };
      const te = trackEndAt(ev.point, dr.tracks);
      if (!te && stationEndNear(ev.point, MISSED_END_PX, dr.tracks)) {
        // Both clicks added a point beside the station: take them back and keep drawing.
        latest.current.draft = { ...dr, points: pts };
        setDraft(latest.current.draft);
        return say(tNow("rail.say.missedStationEnd"));
      }
      finishDraft(
        te
          ? { type: "free", x: te.x, y: te.y, level: te.level }
          : { type: "free", x: at[0], y: at[1], level: draftLevel(dr) },
      );
    };
    let frame = 0;
    // The track with the point a drag of its line adds, until the pointer has moved far enough to mean it.
    let pending: { track: Track; at: { x: number; y: number }; moved: boolean } | null = null;
    /** Counts what a drag asked the engine, so that an answer overtaken by a newer question is dropped. */
    let asked = 0;
    const onMove = (ev: MapMouseEvent) => {
      const s = latest.current;
      const e = engine.current;
      // A crossover's first track is forgotten once another tool is taken.
      if (s.tool !== "crossover") elements.forgetCrossover();
      if (!e || !s.doc) return;
      const ll: LonLat = [ev.lngLat.lng, ev.lngLat.lat];
      const dr = dragging.current;
      if (dr?.kind === "station") {
        const at = e.toLocal(s.doc.origin, ll);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() =>
          setDoc(
            (d) => d && update(d, "stations", dr.id, (st) => ({ ...st, x: at[0] - dr.dx, y: at[1] - dr.dy })),
          ),
        );
        return;
      }
      if (dr?.kind === "changeover") {
        const at = e.toLocal(s.doc.origin, ll);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() =>
          setDoc(
            (d) => d && updateChangeover(d, dr.id, (c) => ({ ...c, x: at[0] - dr.dx, y: at[1] - dr.dy })),
          ),
        );
        return;
      }
      if (dr?.kind === "switch") {
        // The engine answers later: only the answer for the pointer's latest position moves the switch.
        const n = ++asked;
        void e.chainage(dr.track, ll).then(
          (ch) => {
            const offset = dr.offset;
            if (n !== asked || dragging.current !== dr || offset === null || !Number.isFinite(ch)) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() =>
              setDoc(
                (d) => d && update(d, "switches", dr.id, (sw) => ({ ...sw, s: Math.max(0, ch - offset) })),
              ),
            );
          },
          () => undefined,
        );
        return;
      }
      if (dr?.kind === "point") {
        if (pending && !pending.moved) {
          if (Math.hypot(ev.point.x - pending.at.x, ev.point.y - pending.at.y) < 3) return;
          const added = pending.track;
          pending.moved = true;
          setDoc((d) => d && update(d, "tracks", dr.id, () => added));
          setSel({ id: dr.id, pi: dr.index });
        }
        const at = e.toLocal(s.doc.origin, ll);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() =>
          setDoc(
            (d) =>
              d &&
              update(d, "tracks", dr.id, (t) => ({
                ...t,
                points: t.points.map((p, i) => (i === dr.index ? { ...p, x: at[0], y: at[1] } : p)),
              })),
          ),
        );
        return;
      }
      if (dr?.kind === "signal") {
        const n = ++asked;
        void e.signalAnchor(ll, pxToM(30)).then(
          (anchor) => {
            if (n !== asked || dragging.current !== dr || !anchor) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() =>
              setDoc(
                (d) => d && updateSignal(d, dr.id, (x) => ({ ...x, at: anchor }), sigs(latest.current.view)),
              ),
            );
          },
          () => undefined,
        );
        return;
      }
      // The existing railway under the pointer, for the click that may follow.
      if (s.tool === "track" && !s.draft) {
        // The connection point a click here would start from.
        showHint(connectionAt(ev.point, s.trackOpts.tracks));
        void askSnap(e, ev);
      }
      if (s.tool === "track" && s.draft) {
        const origin = s.doc.origin;
        const here = e.toLocal(origin, ll);
        // A turnout just placed, its branch without a point yet: it leaves to the pointer's side and faces
        // the way the pointer is along the track.
        const br = branching(s.draft, branchOf.current);
        const sw = br ? s.doc.switches.find((x) => x.id === br.switch) : null;
        const host = sw ? s.view?.tracks.find((t) => t.id === sw.track) : null;
        if (sw && host && (sw.kind === "turnout" || sw.kind === "double_junction")) {
          const want = turnoutToward(
            host.centre.map((c) => e.toLocal(origin, c)),
            sw.s,
            here,
          );
          if (want && (want.side !== sw.side || want.direction !== sw.direction))
            setDoc((d) => d && update(d, "switches", sw.id, (x) => ({ ...x, ...want })));
        }
        const drawn = faced(s.draft, here);
        const conn = connectionAt(ev.point, s.draft.tracks, comesFrom(drawn), drawn.start);
        showHint(conn);
        const te = conn ? null : trackEndAt(ev.point, s.draft.tracks);
        const follow = (at: [number, number]) => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            const d0 = latest.current.draft;
            if (!d0) return;
            const d = faced(d0, at);
            const endC = conn ? connLocal(conn.anchor) : null;
            setDraft(autoLeads(d, connLocal(d.start), endC, at, minLead));
            setCursor({ at, conn });
          });
        };
        follow(te ? [te.x, te.y] : here);
        // An existing railway close by takes the end onto it once the engine has found it.
        const n = ++asked;
        if (!te)
          void askSnap(e, ev).then((snap) => {
            if (snap && n === asked && engine.current === e) follow(e.toLocal(origin, snap.lonlat));
          });
      }
    };
    const onDown = (ev: MapMouseEvent) => {
      const s = latest.current;
      if (s.tool !== "select" || !s.doc || !engine.current) return;
      // Shift-click picks more elements, and several picked ones are not dragged.
      if (ev.originalEvent?.shiftKey || s.sel?.more?.length) return;
      // A press on a handle (a corner point, a lead, an end) drags the handle only: taken for the line
      // under it too, it added a corner point that followed the pointer, so a dragged point left a copy
      // of itself and a dragged lead dropped a point where it was let go (Syria test, B089, B090).
      const target = ev.originalEvent?.target;
      if (target instanceof Element && target.closest(".maplibregl-marker")) return;
      const box: [[number, number], [number, number]] = [
        [ev.point.x - 4, ev.point.y - 4],
        [ev.point.x + 4, ev.point.y + 4],
      ];
      const layers = HIT_LAYERS.filter((l) => map.getLayer(l));
      const hits = map.queryRenderedFeatures(box, { layers });
      const ref = pickElement(
        s.doc,
        hits.map((h) => Number(h.properties?.ref)),
        sigs(s.view),
      );
      if (!ref || s.sel?.id !== ref) return;
      const ll: LonLat = [ev.lngLat.lng, ev.lngLat.lat];
      const kind = kindOf(s.doc, ref, sigs(s.view));
      if (kind === "station") {
        const st = s.doc.stations.find((x) => x.id === ref)!;
        const at = engine.current.toLocal(s.doc.origin, ll);
        dragging.current = { kind: "station", id: ref, dx: at[0] - st.x, dy: at[1] - st.y };
      } else if (kind === "switch") {
        const sw = s.doc.switches.find((x) => x.id === ref)!;
        // Where on its track the switch was taken hold of: the engine answers later, and the switch moves
        // once it has.
        const drag = { kind: "switch" as const, id: ref, track: sw.track, offset: null as number | null };
        dragging.current = drag;
        void engine.current.chainage(sw.track, ll).then(
          (ch) => {
            if (Number.isFinite(ch)) drag.offset = ch - sw.s;
          },
          () => undefined,
        );
      } else if (kind === "signal") {
        dragging.current = { kind: "signal", id: ref };
      } else if (kind === "changeover") {
        const c = s.doc.changeovers!.find((x) => x.id === ref)!;
        const at = engine.current.toLocal(s.doc.origin, ll);
        dragging.current = { kind: "changeover", id: ref, dx: at[0] - c.x, dy: at[1] - c.y };
      } else if (kind === "track") {
        // Dragging the selected track's line adds a corner point there and moves it, instead of panning
        // the map (Syria test, B071). A click without a move adds nothing (see onUp).
        const t = s.doc.tracks.find((x) => x.id === ref)!;
        const at = engine.current.toLocal(s.doc.origin, ll);
        const [next, index] = insertPoint(t, at, (a) => connLocal(a)?.p ?? null);
        dragging.current = { kind: "point", id: ref, index };
        pending = { track: next, at: ev.point, moved: false };
      } else return;
      ev.preventDefault();
      map.dragPan.disable();
      hold(true);
    };
    const onUp = () => {
      pending = null;
      if (dragging.current && dragging.current.kind !== "end") {
        dragging.current = null;
        map.dragPan.enable();
        hold(false);
      }
    };
    map.on("click", onClick);
    map.on("dblclick", onDbl);
    map.on("mousemove", onMove);
    map.on("mousedown", onDown);
    map.on("mouseup", onUp);
    map.on("move", onMapMove);
    return () => {
      map.off("move", onMapMove);
      map.off("click", onClick);
      map.off("dblclick", onDbl);
      map.off("mousemove", onMove);
      map.off("mousedown", onDown);
      map.off("mouseup", onUp);
      cancelAnimationFrame(frame);
      elements.dispose();
    };
  }, [
    map,
    hold,
    branchOf,
    pendingTurnout,
    pendingStub,
    connectionAt,
    showHint,
    stationEndNear,
    trackEndAt,
    connLocal,
    finishDraft,
    minLead,
    pxToM,
    startDraft,
    say,
    showIssues,
    editTracks,
    local,
    // Refs and state setters: always the same.
    dragging,
    engine,
    latest,
    setCursor,
    setDoc,
    setDraft,
    setNote,
    setSel,
    setTool,
  ]);
}
