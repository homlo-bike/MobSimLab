import { type MapMouseEvent } from "maplibre-gl";
import { tNow } from "../../../i18n/i18n";
import { addSwitch, autoLeads, update } from "../doc";
import { draftLevel } from "../editorState";
import { HIT_LAYERS } from "../mapLayers";
import { facingStart } from "../connectionPick";
import { addMerge, mergeLengthM, stationStub, stubLengthM } from "../merges";
import { newTrack } from "../doc";
import type { RailEditorEngine } from "../editorEngine";
import type { Anchor, ConnectionView, ExistingSnap, LonLat, Network, Track } from "../types";
import { engineErrorText } from "../../../i18n/engine";
import { branching } from "../editorState";
import { type SideHit, sideTrackAt, turnoutToward } from "../turnoutFollow";
import type { ClickContext, ClickState } from "./context";

/** A click this close to a station end (px) that hit no connection point meant the station end. */
export const MISSED_END_PX = 30;
/** How close to a drawn track's outer line a click is on its side, px. */
const SIDE_PX = 8;
/** Single track between a merge and the turnout it leads to, when a double track is finished on a single track's side, m. */
const MERGE_LINK_M = 30;
/** Double track kept before a merge where a double track is finished on a single track's side, m. */
const MERGE_CLEAR_M = 5;

/**
 * Purpose: the Track tool's map clicks: starting a track at a connection point, a track end or a drawn track's
 * side, adding its points, and ending it on a connection point, a track end or another track's side, with the
 * snaps onto existing railways and the station stubs and merges between single and double track.
 * Output: the click, and what the editor's double-click and pointer moves share with it.
 * Side effects: none until a click; `onMapMove` forgets the last snap when the map moves.
 */
export function trackClicks(
  ctx: ClickContext,
  placeSwitch: (e: RailEditorEngine, ll: LonLat, crossover: boolean) => void,
) {
  const {
    map,
    engine,
    latest,
    say,
    setDoc,
    setNote,
    setDraft,
    setCursor,
    setTool,
    connectionAt,
    stationEndNear,
    trackEndAt,
    connLocal,
    finishDraft,
    pendingStub,
    startDraft,
    minLead,
    pxToM,
    branchOf,
    local,
  } = ctx;
  // Where the track being drawn comes from: its last point, or its start.
  const comesFrom = (dr: Track): [number, number] | null => {
    const last = dr.points[dr.points.length - 1];
    return last
      ? [last.x, last.y]
      : (connLocal(dr.start)?.p ?? (dr.start.type === "free" ? [dr.start.x, dr.start.y] : null));
  };
  // A track started at a station leaves from the end facing its next point (zoomed out, the click
  // that started it could not tell the ends apart).
  const faced = (dr: Track, toward: [number, number]): Track => {
    if (dr.points.length) return dr;
    const start = facingStart(
      dr.start,
      toward,
      latest.current.view?.connections ?? [],
      (a) => connLocal(a)?.p ?? null,
    );
    return start === dr.start ? dr : { ...dr, start };
  };
  // Where the pointer last rested and the existing railway there, asked of the engine as the pointer moves
  // (it answers later): a click takes the answer for its own position, so placing a point never waits.
  // The answer is for a place on the map, not the screen: once the map moves under a resting pointer (a
  // scroll, a key, a drag) the same screen spot is somewhere else, and every click there took the old
  // answer, so the points of a track piled up on one spot (Syria test, Homs–Hama: 70 points, 1.2 km off).
  let snapped: { x: number; y: number; snap: ExistingSnap | null } | null = null;
  let snapAsked = 0;
  const askSnap = (e: RailEditorEngine, ev: MapMouseEvent) => {
    const n = ++snapAsked;
    const { x, y } = ev.point;
    return e.existingSnap([ev.lngLat.lng, ev.lngLat.lat], pxToM(10)).then(
      (snap) => {
        if (n === snapAsked) snapped = { x, y, snap };
        return snap;
      },
      () => null,
    );
  };
  const snapAt = (pt: { x: number; y: number }) =>
    snapped && Math.hypot(snapped.x - pt.x, snapped.y - pt.y) <= 2 ? snapped.snap : null;
  const onMapMove = () => {
    snapped = null;
    snapAsked++;
  };
  // The drawn track whose side a click is on, at `level` there, other than the track being drawn.
  const sideAt = (at: [number, number], exclude: number | null, level: string) => {
    const s = latest.current;
    const e = engine.current;
    if (!s.view || !s.doc || !e) return null;
    const origin = s.doc.origin;
    return sideTrackAt(
      s.view.tracks,
      new Set(s.doc.tracks.map((t) => t.id)),
      at,
      exclude,
      level,
      pxToM(SIDE_PX),
      s.view.params.track_centre_m ?? 0,
      (ll) => e.toLocal(origin, ll),
    );
  };
  // Ends the track being drawn on the side of a drawn track: a turnout there, facing the way the new track comes
  // from and leaving to its side, takes the track's end (Damascus, Hijaz: a track could only end on another's
  // turnout placed beforehand, or on its ends).
  /** The mode's values and catalogue for merges and stubs: its default turnout, the turnout, track centres. */
  const mergeParams = (mode: string | null | undefined) => {
    const v = latest.current.view;
    if (!v) return null;
    const m = mode ? v.modes[mode as keyof typeof v.modes] : undefined;
    const params = m?.params ?? v.params;
    const element = params.default_turnout || v.params.default_turnout;
    const option = (m?.turnouts ?? v.turnouts).find((o) => o.id === element);
    return { element, params, mergeM: mergeLengthM(option, params.track_centre_m) };
  };
  /**
   * A station's two-track connection point for a single track, when it is nearer the click than the one-track
   * point found: the single track then joins a short double track out of the station that merges into it
   * (Homlo, 18 Dec 2026).
   */
  const twoTrackFor = (
    pt: { x: number; y: number },
    single: ConnectionView | null,
    from: [number, number] | null,
    not: Anchor | null,
  ): ConnectionView | null => {
    const two = connectionAt(pt, 2, from, not);
    if (!two || two.anchor.type !== "station" || two.used) return null;
    // Only onto two station tracks no track joins at this end yet: else the single point the pick chose is meant.
    const a = two.anchor;
    const taken = latest.current.view?.connections.some(
      (x) =>
        x.used &&
        x.anchor.type === "station" &&
        x.anchor.station === a.station &&
        x.anchor.end === a.end &&
        x.anchor.tracks.some((k) => a.tracks.includes(k)),
    );
    if (taken) return null;
    const px = (c: ConnectionView) => {
      const q = map.project(c.lonlat);
      return Math.hypot(q.x - pt.x, q.y - pt.y);
    };
    return !single || px(two) < px(single) ? two : null;
  };
  /** The drawing with a station stub out of a two-track connection point, and the merge leg a single track takes. */
  const stubOut = (doc: Network, c: ConnectionView, minId: number): [Network, Anchor] | null => {
    const lc = connLocal(c.anchor);
    const mp = mergeParams(c.mode);
    if (!lc || !mp || c.anchor.type !== "station" || !mp.element) return null;
    // The station's track centres: between its connection points for each of the two tracks.
    const a = c.anchor;
    const one = (k: number | undefined) =>
      latest.current.view?.connections.find(
        (x) =>
          x.anchor.type === "station" &&
          x.anchor.station === a.station &&
          x.anchor.end === a.end &&
          x.anchor.tracks.length === 1 &&
          x.anchor.tracks[0] === k,
      );
    const [c0, c1] = [one(a.tracks[0]), one(a.tracks[1])];
    const lineE = mp.params.track_centre_m;
    const stationE =
      c0 && c1
        ? Math.hypot(local(c0.lonlat)[0] - local(c1.lonlat)[0], local(c0.lonlat)[1] - local(c1.lonlat)[1])
        : lineE;
    const length = stubLengthM(stationE, lineE, mp.params.min_radius_m, mp.mergeM);
    const o = latest.current.trackOpts;
    return stationStub(
      doc,
      { anchor: c.anchor, ...lc },
      length,
      { level: c.level, power: o.power, use: o.use, ...(c.mode !== doc.mode ? { mode: c.mode } : {}) },
      mp.element,
      minId,
    );
  };
  const finishOnSide = (dr: Track, hit: SideHit, at: [number, number]) => {
    const now = latest.current;
    if (!now.doc) return;
    const from = comesFrom(dr);
    const want = from ? turnoutToward(hit.centre, hit.s, from) : null;
    const trackMode = now.view?.tracks.find((t) => t.id === hit.track)?.mode ?? now.doc.mode;
    const element =
      (trackMode === now.doc.mode ? now.switchOpts.element : null) ??
      now.view?.modes[trackMode]?.params.default_turnout ??
      now.view?.params.default_turnout ??
      "";
    // A double track onto the side of a single track: it merges into a short single track that leaves the
    // single track by a turnout (Homlo, 20 Dec 2026).
    const merging = dr.tracks === 2 && hit.tracks === 1;
    const mp = merging
      ? mergeParams(now.view?.tracks.find((t) => t.id === dr.id)?.mode ?? dr.mode ?? now.doc.mode)
      : null;
    const run: [number, number] | null = from ? [at[0] - from[0], at[1] - from[1]] : null;
    const runM = run ? Math.hypot(run[0], run[1]) : 0;
    if (merging && mp?.element && from && runM - MERGE_LINK_M < mp.mergeM + MERGE_CLEAR_M) {
      // Not enough double track before the click for the merge: add a point further back, or end further away.
      say(tNow("rail.say.mergeNoRoom", { need: Math.ceil(mp.mergeM + MERGE_LINK_M + MERGE_CLEAR_M) }));
      return;
    }
    const junction = hit.tracks === 2 && dr.tracks === 2;
    const [d0, id] = addSwitch(now.doc, {
      kind: junction ? "double_junction" : "turnout",
      track: hit.track,
      s: hit.s,
      element,
      side: want?.side ?? 1,
    });
    const d = want ? update(d0, "switches", id, (x) => ({ ...x, direction: want.direction })) : d0;
    // The drawing the track is finished on.
    latest.current.doc = d;
    setDoc(d);
    if (merging && run && mp?.element) {
      // The double track ends short of the click by the merge's single track, which runs on to the turnout.
      const [dx, dy] = run;
      const l = runM || 1;
      const level = draftLevel(dr);
      // A join on the way may have given the track another id.
      const made = finishDraft({
        type: "free",
        x: at[0] - (dx / l) * MERGE_LINK_M,
        y: at[1] - (dy / l) * MERGE_LINK_M,
        level,
      });
      setDoc((x) => {
        if (!x || made === null || !x.tracks.some((t) => t.id === made)) return x;
        const [d1, merge] = addMerge(x, made, "end", mp.element);
        const o = latest.current.trackOpts;
        const link: Track = {
          ...newTrack(
            d1,
            { type: "switch", switch: id, leg: 0 },
            { tracks: 1, level, power: o.power, use: o.use },
          ),
          end: { type: "switch", switch: merge, leg: 0 },
        };
        return { ...d1, tracks: [...d1.tracks, link] };
      });
    } else finishDraft({ type: "switch", switch: id, leg: 0 });
    setNote(tNow("rail.say.sideTurnout", { track: hit.track }), "tool");
  };
  /** A click with the Track tool. */
  const trackClick = (
    ev: MapMouseEvent,
    s: ClickState,
    e: RailEditorEngine,
    ll: LonLat,
    at: [number, number],
  ) => {
    // The branch of a turnout just placed, not drawn yet: a click back on the turnout's track
    // places the next turnout there instead (Damascus test, B097: the click drew a stray
    // branch to it).
    const br = branching(s.draft, branchOf.current);
    // Not a click on the turnout itself: that is where its branch starts (B037).
    const from = s.draft ? connLocal(s.draft.start)?.p : null;
    if (br && from && Math.hypot(at[0] - from[0], at[1] - from[1]) > pxToM(20)) {
      const box: [[number, number], [number, number]] = [
        [ev.point.x - 5, ev.point.y - 5],
        [ev.point.x + 5, ev.point.y + 5],
      ];
      const layers = HIT_LAYERS.filter((l) => map.getLayer(l));
      const refs = map.queryRenderedFeatures(box, { layers }).map((h) => Number(h.properties?.ref));
      if (refs.includes(br.track)) {
        // The turnout just placed goes with its branch, so the click puts it there instead.
        setDraft(null);
        setCursor(null);
        setTool("turnout");
        // The last build holds the branch up to the cursor, right under the click: build the
        // drawing without it first, or the turnout lands on the branch (Syria retest, B099).
        void e.build(latest.current.doc ?? s.doc, null, true).then(
          () => placeSwitch(e, ll, false),
          (err: unknown) => say(engineErrorText(err), "error"),
        );
        return;
      }
    }
    // A free point close to an existing railway snaps onto it, so the track joins it.
    const snap = snapAt(ev.point);
    const p = snap ? e.toLocal(s.doc.origin, snap.lonlat) : at;
    if (!s.draft) {
      // The second click of a double-click that ended a track does not start the next one.
      if ((ev.originalEvent?.detail ?? 1) > 1) return;
      const c = connectionAt(ev.point, s.trackOpts.tracks);
      // A single track from a station's two-track point leaves a short double track that merges into it.
      const two = s.trackOpts.tracks === 1 ? twoTrackFor(ev.point, c, null, null) : null;
      const stub = two && stubOut(s.doc, two, 0);
      if (stub) {
        latest.current.doc = stub[0];
        setDoc(stub[0]);
        startDraft(stub[1], stub[0], two.level, 1);
        const leg = stub[1];
        const host =
          leg.type === "switch" ? stub[0].switches.find((w) => w.id === leg.switch)?.track : undefined;
        const drawn = latest.current.draft;
        if (drawn && host !== undefined) pendingStub.current = { draft: drawn.id, track: host };
        return;
      }
      const te = c ? null : trackEndAt(ev.point, null);
      if (c) startDraft(c.anchor, s.doc, c.level, c.tracks === 2 ? 2 : 1);
      // From a track end the new track is at the level chosen in the panel; the end keeps its own, so a
      // different one ramps from there (it took the end's level, and a cutting drawn on from a tunnel
      // stayed a tunnel: Damascus, Qadam–Hijaz).
      // It has the number of tracks chosen in the panel too: from an end with the other number, the two meet
      // in a merge once it is drawn (Homlo, 20 Dec 2026). One line of a double track's end carries on alone.
      else if (te)
        startDraft(
          { type: "free", x: te.x, y: te.y, level: te.level },
          s.doc,
          s.trackOpts.level,
          te.line !== undefined ? 1 : s.trackOpts.tracks,
        );
      // A click just beside a station end meant it: a free start there is a track that joins nothing.
      else if (stationEndNear(ev.point, MISSED_END_PX, s.trackOpts.tracks))
        say(tNow("rail.say.missedStationEnd"));
      // On the side of a drawn track at the level chosen: the new track leaves it by a turnout there.
      else if (sideAt(at, null, s.trackOpts.level)) placeSwitch(e, ll, false);
      else startDraft({ type: "free", x: p[0], y: p[1] }, s.doc, s.trackOpts.level, s.trackOpts.tracks);
      return;
    }
    const dr = faced(s.draft, p);
    latest.current.draft = dr;
    const c = connectionAt(ev.point, dr.tracks, comesFrom(dr), dr.start);
    const two = dr.tracks === 1 ? twoTrackFor(ev.point, c, comesFrom(dr), dr.start) : null;
    const stub = two && stubOut(s.doc, two, dr.id + 1);
    if (stub) {
      latest.current.doc = stub[0];
      setDoc(stub[0]);
      return finishDraft(stub[1]);
    }
    if (c) return finishDraft(c.anchor);
    const te = trackEndAt(ev.point, dr.tracks);
    if (te) return finishDraft({ type: "free", x: te.x, y: te.y, level: te.level });
    // Not right where the track starts: a click there next to its own turnout or track end adds a point.
    const start = connLocal(dr.start)?.p ?? (dr.start.type === "free" ? [dr.start.x, dr.start.y] : null);
    const nearStart = !dr.points.length && !!start && Math.hypot(at[0] - start[0], at[1] - start[1]) < 30;
    const side = snap || nearStart ? null : sideAt(at, dr.id, draftLevel(dr));
    if (side) return finishOnSide(dr, side, at);
    // A click on the point just placed (a double click's first half, or a click while the map moved) adds
    // no second point there.
    const last = dr.points[dr.points.length - 1];
    if (last && Math.hypot(last.x - p[0], last.y - p[1]) < Math.max(0.5, pxToM(3))) return;
    const pts = [...dr.points, { x: p[0], y: p[1], level: draftLevel(dr) }];
    const next = autoLeads({ ...dr, points: pts }, connLocal(dr.start), null, null, minLead);
    setDraft(next);
  };
  return { trackClick, comesFrom, faced, askSnap, onMapMove };
}
