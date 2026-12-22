import { Marker, type Map as MapLibreMap, type MapMouseEvent } from "maplibre-gl";
import { type Dispatch, type MutableRefObject, type SetStateAction, useEffect } from "react";
import { useShiftClickSelect } from "../../map/shiftClick";
import { activeLanguage, tNow } from "../../i18n/i18n";
import { basemapLabels, featuresFromLabels, preferTransitKind } from "../naming/labels";
import { describeChoice, nameForNewPlace, STATION_PLACE_RADIUS_M } from "../naming/names";
import { placesOtherThan } from "../naming/registry";
import { snapToOtherProjects } from "../other-projects/snap";
import {
  addSignal,
  addChangeover,
  addStation,
  addSwitch,
  autoLeads,
  fallbackStationName,
  insertPoint,
  kindOf,
  pickElement,
  type LeadRule,
  type LocalConnection,
  stationPlaces,
  update,
  updateChangeover,
  updateSignal,
} from "./doc";
import { labelElement, stationAt } from "./editorDom";
import {
  type Cursor,
  type DraggingRef,
  draftLevel,
  type LatestRef,
  type Selection,
  sigs,
  toggleInSelection,
} from "./editorState";
import { HIT_LAYERS, ISSUE_LAYERS } from "./mapLayers";
import type { RailTool } from "./railPanelTypes";
import { updateLine } from "./serviceLines";
import { facingStart } from "./connectionPick";
import { addMerge, mergeLengthM, stationStub, stubLengthM } from "./merges";
import { newTrack } from "./doc";
import type { TrackEnd } from "./trackEnds";
import type { RailEditorEngine } from "./editorEngine";
import type { Anchor, ConnectionView, ExistingSnap, LonLat, Network, Track, TrackHit } from "./types";
import { engineErrorText, engineTextNow } from "../../i18n/engine";
import { type Branch, branching } from "./editorState";
import type { ConsoleKind } from "../../shell/messageConsole";
import { editViewOf, splitTrack, stationOnTrack, type TrackEditResult } from "./trackEdit";
import { type SideHit, sideTrackAt, turnoutToward } from "./turnoutFollow";
import { addCrossoverBetween, crossoverBetween, type LadderStep } from "./crossoverLink";

/** How far a split may move from the click to a straight, level stretch, m. */
const SPLIT_SEARCH_M = 300;
/** How close to a drawn track's outer line a click is on its side, px. */
const SIDE_PX = 8;
/** How long a note beside a click stays on the map, ms. */
const FLASH_MS = 4000;

/** A click this close to a station end (px) that hit no connection point meant the station end. */
const MISSED_END_PX = 30;
/** How far apart the clicks of a double-click may land, px (a hand moves a little between them). */
const DOUBLE_CLICK_PX = 6;

/**
 * Purpose: the editor's map clicks, double-clicks and drags: placing stations, drawing tracks,
 * placing switches and signals, picking a service line's stops, selecting and moving elements.
 * Side effects: registers handlers on the map while mounted.
 */
/** Single track between a merge and the turnout it leads to, when a double track is finished on a single track's side, m. */
const MERGE_LINK_M = 30;
/** Double track kept before a merge where a double track is finished on a single track's side, m. */
const MERGE_CLEAR_M = 5;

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
}: {
  map: MapLibreMap | null;
  engine: MutableRefObject<RailEditorEngine | null>;
  latest: LatestRef;
  dragging: DraggingRef;
  /** Holds the drawing back while a drag is under way, so the drag is one change to undo. */
  hold: (on: boolean) => void;
  say: (m: string, kind?: "warning" | "error") => void;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  setSel: Dispatch<SetStateAction<Selection | null>>;
  setTool: Dispatch<SetStateAction<RailTool>>;
  setNote: (text: string | null, kind?: ConsoleKind) => void;
  setDraft: Dispatch<SetStateAction<Track | null>>;
  setCursor: Dispatch<SetStateAction<Cursor | null>>;
  connectionAt: (
    pt: { x: number; y: number },
    wantTracks: number | null,
    from?: [number, number] | null,
    /** An anchor that is no hit: the start of the track being drawn. */
    not?: Anchor | null,
  ) => ConnectionView | null;
  /** Names the station tracks of the connection point the next click takes, where points overlap. */
  showHint: (taken: ConnectionView | null) => void;
  /** Whether a station end with connections for `wantTracks` tracks is within `px` of a point. */
  stationEndNear: (pt: { x: number; y: number }, px: number, wantTracks: number) => boolean;
  trackEndAt: (pt: { x: number; y: number }, wantTracks: number | null) => TrackEnd | null;
  connLocal: (a: Anchor) => LocalConnection | null;
  finishDraft: (end: Anchor | null) => number | null;
  /** The station stub drawn for the track being drawn, which goes again if that track is dropped. */
  pendingStub: MutableRefObject<{ draft: number; track: number } | null>;
  startDraft: (start: Anchor, d: Network, level: Track["level"], tracks: 1 | 2) => void;
  minLead: number | LeadRule;
  pxToM: (px: number) => number;
  /** Opens what the clicked error and warning markers are about (indexes into the view's issues) at a point. */
  showIssues: (ns: number[], at: { x: number; y: number }) => void;
  /** The turnout the Turnout tool placed last, whose branch is being drawn (see `branching`). */
  branchOf: MutableRefObject<Branch | null>;
  /** The turnout placed for the track being drawn as its branch, removed again when that is dropped. */
  pendingTurnout: MutableRefObject<{ draft: number; switch: number } | null>;
  /** Applies a split, a join or two single tracks, or says why it could not be made. */
  editTracks: (r: TrackEditResult, done: (ids: number[]) => string) => void;
  /** Degrees to the drawing's local metres. */
  local: (ll: LonLat) => [number, number];
}) {
  // Shift-click adds tracks and stations to the selection, so box zoom must not take Shift.
  useShiftClickSelect(map);
  useEffect(() => {
    if (!map) return;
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
    // A short note beside a click on the map, gone after a few seconds.
    let flash: Marker | null = null;
    let flashTimer: ReturnType<typeof setTimeout> | undefined;
    const flashAt = (ll: LonLat, text: string) => {
      flash?.remove();
      clearTimeout(flashTimer);
      const el = labelElement(text);
      el.dataset.mapNote = "";
      flash = new Marker({ element: el, anchor: "top-left", offset: [14, 10] }).setLngLat(ll).addTo(map);
      flashTimer = setTimeout(() => {
        flash?.remove();
        flash = null;
      }, FLASH_MS);
    };
    const snapAt = (pt: { x: number; y: number }) =>
      snapped && Math.hypot(snapped.x - pt.x, snapped.y - pt.y) <= 2 ? snapped.snap : null;
    const onMapMove = () => {
      snapped = null;
      snapAsked++;
    };
    // The first of two separate tracks clicked for a crossover between them: where, and the stretch it may use
    // (the whole track: a crossover may sit on a curve, which the checks judge).
    // After a crossover, the second track, from where the next click goes on with a ladder of crossovers.
    let crossFrom: { track: number; s: number; straight: [number, number]; ladder?: LadderStep } | null =
      null;
    // The first track of a crossover picked by a click on it.
    const pickCrossFrom = (hit: TrackHit, ll: LonLat) => {
      crossFrom = { track: hit.track, s: hit.s, straight: [0, Infinity] };
      const text = tNow("rail.say.crossoverPickOther");
      flashAt(ll, text);
      say(text);
    };
    // A crossover between two separate tracks side by side: a turnout on each and a short track between them.
    const crossBetween = (from: NonNullable<typeof crossFrom>, to: TrackHit, element: string, ll: LonLat) => {
      const now = latest.current;
      const e = engine.current;
      if (!now.doc || !now.view || !e) return;
      const origin = now.doc.origin;
      const g = (id: number) => now.view!.tracks.find((x) => x.id === id);
      const ga = g(from.track);
      const gb = g(to.track);
      const ta = now.doc.tracks.find((t) => t.id === from.track);
      const turnout = (now.view.modes[ga?.mode ?? now.doc.mode]?.turnouts ?? now.view.turnouts).find(
        (x) => x.id === element,
      );
      const a = turnout?.length_a_m;
      const n = turnout?.crossing_ratio_n;
      if (!ga || !gb || !ta || !a || !n) return say(tNow("rail.say.clickTrackSwitch"));
      const within = (st: [number, number] | null | undefined, length: number): [number, number] => [
        Math.max(0, st?.[0] ?? 0),
        Math.min(length, st?.[1] ?? length),
      ];
      const plan = crossoverBetween(
        ga.centre.map((p) => e.toLocal(origin, p)),
        from.s,
        within(from.straight, ga.length_m),
        gb.centre.map((p) => e.toLocal(origin, p)),
        within(null, gb.length_m),
        { a, b: Math.max(0, (turnout.total_length_m ?? 2 * a) - a), n },
        from.ladder ?? null,
      );
      // A click that cannot go on with a ladder starts a new crossover there.
      if (!plan.ok && from.ladder) return pickCrossFrom(to, ll);
      if (!plan.ok) {
        if (plan.why === "notParallel") return say(tNow("rail.say.crossoverNotParallel"));
        if (plan.why === "tooClose")
          return say(tNow("rail.say.crossoverTooClose", { m: Math.round(plan.spacing * 10) / 10 }));
        return say(tNow("rail.say.crossoverNoRoom", { need: plan.need, have: plan.have }));
      }
      // The next click on a track beside the second goes on with a ladder from there.
      crossFrom = {
        track: to.track,
        s: plan.next.s,
        straight: within(null, gb.length_m),
        ladder: { from: plan.next.s, way: plan.next.way },
      };
      const [d, made] = addCrossoverBetween(now.doc, ta, to.track, plan, element);
      setDoc(d);
      setSel({ id: made.link });
      say(tNow("rail.say.crossoverLadder"));
    };
    // Places a turnout or crossover on the track under a click, and starts a turnout's branch.
    const placeSwitch = (e: RailEditorEngine, ll: LonLat, crossover: boolean) => {
      const params = latest.current.view?.params;
      // The engine says which track is under the click.
      void e.nearestTrack(ll, pxToM(10)).then(
        (hit) => {
          const now = latest.current;
          if (engine.current !== e || !now.doc) return;
          // Never on the track being drawn, which the last build holds up to the cursor (B099).
          if (!hit || !now.doc.tracks.some((t) => t.id === hit.track))
            return say(tNow("rail.say.clickTrackSwitch"));
          // A turnout or crossover may sit on a curve: the checks judge its radius (Homlo: a crossover
          // needing straight track made a station on a slight curve impossible to design).
          // The panel's element is from the catalogue of the mode for new elements; a track of
          // another railway system gets its own mode's default turnout.
          const trackMode = now.view?.tracks.find((t) => t.id === hit.track)?.mode ?? now.doc.mode;
          const catalogue = now.view?.modes[trackMode];
          const element =
            (trackMode === now.doc.mode ? now.switchOpts.element : null) ??
            catalogue?.params.default_turnout ??
            params?.default_turnout ??
            "";
          if (crossover && hit.tracks === 1) {
            // Two separate tracks: the first click picks one, the second the one beside it.
            if (!crossFrom || crossFrom.track === hit.track) return pickCrossFrom(hit, ll);
            return crossBetween(crossFrom, hit, element, ll);
          }
          if (crossover) {
            crossFrom = null;
            const t = (catalogue?.turnouts ?? now.view?.turnouts)?.find((x) => x.id === element);
            const len = t ? 2 * (t.length_a_m ?? 0) + hit.spacing * (t.crossing_ratio_n ?? 0) : 0;
            // Keep it on the parallel stretch: not past the track's ends, nor where the tracks spread
            // towards a platform (both are errors the planner then has to fix by dragging).
            const g = now.view?.tracks.find((x) => x.id === hit.track);
            const lo = Math.max(g?.spread_m[0] ?? -Infinity, 0);
            const hi = (g ? g.length_m - g.spread_m[1] : Infinity) - len;
            if (hi < lo)
              return say(
                tNow("rail.say.crossoverNoRoom", {
                  need: Math.ceil(len),
                  have: Math.max(0, Math.floor(hi + len - lo)),
                }),
              );
            const [d, id] = addSwitch(now.doc, {
              kind: now.switchOpts.scissors ? "scissors" : "crossover",
              track: hit.track,
              s: Math.min(Math.max(hit.s - len / 2, lo), hi),
              element,
              side: 1,
            });
            setDoc(d);
            setSel({ id });
            return;
          }
          const junction = hit.tracks === 2 && now.switchOpts.junction;
          const [d, id] = addSwitch(now.doc, {
            kind: junction ? "double_junction" : "turnout",
            track: hit.track,
            s: hit.s,
            element,
            side: hit.side >= 0 ? 1 : -1,
          });
          setDoc(d);
          setTool("track");
          startDraft({ type: "switch", switch: id, leg: 0 }, d, now.trackOpts.level, junction ? 2 : 1);
          branchOf.current = { switch: id, track: hit.track };
          // Removed again if its branch is not drawn after all (Syria test, turnout 12 on track 9).
          const drawn = latest.current.draft;
          if (drawn) pendingTurnout.current = { draft: drawn.id, switch: id };
        },
        // Never a click that does nothing and says nothing.
        (err: unknown) => say(engineErrorText(err), "error"),
      );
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
    const onClick = (ev: MapMouseEvent) => {
      const s = latest.current;
      const e = engine.current;
      if (!e || !s.doc) return;
      const ll: LonLat = [ev.lngLat.lng, ev.lngLat.lat];
      const at = e.toLocal(s.doc.origin, ll);
      const params = s.view?.params;
      // Creating a service line: each click on a station adds the next stop, if trains can get there.
      const pickLine = s.tool === "line" && s.picking ? s.doc.lines?.find((l) => l.id === s.picking) : null;
      if (s.tool === "line") {
        if (!pickLine) return;
        const station = stationAt(map, ev.point, s.doc, s.view);
        if (station === null) return say(tNow("rail.pick.clickStation"));
        const name = s.doc.stations.find((x) => x.id === station)?.name ?? tNow("rail.pick.thisStation");
        const last = pickLine.stations[pickLine.stations.length - 1];
        if (last === station) return say(tNow("rail.pick.lastAlready", { name }));
        if (pickLine.stations.includes(station)) return say(tNow("rail.pick.already", { name }));
        const add = () => {
          setDoc(
            (d) =>
              d &&
              updateLine(d, pickLine.id, (l) =>
                // A second click while the engine was still checking the first.
                l.stations[l.stations.length - 1] === station
                  ? l
                  : { ...l, stations: [...l.stations, station] },
              ),
          );
          setNote(
            pickLine.stations.length === 0
              ? tNow("rail.pick.first", { name })
              : tNow("rail.pick.added", { name }),
            "tool",
          );
        };
        if (last === undefined) return add();
        // The engine says whether trains can get there from the last stop.
        void e.reachable(last, station).then(
          (reach) => {
            if (engine.current !== e) return;
            if (!reach.ok)
              return say(
                reach.reason
                  ? engineTextNow({ text: reach.reason, msg: reach.reason_msg })
                  : tNow("rail.pick.unreachable", { name }),
              );
            add();
          },
          (err: unknown) => say(engineErrorText(err), "error"),
        );
        return;
      }
      if (s.tool === "station") {
        // Next to an existing stop or station it is part of that one; otherwise named from the map.
        const places = [...placesOtherThan("rail"), ...stationPlaces(s.doc, s.view)];
        const choice = nameForNewPlace(ll, {
          places,
          // A station is named after the place it serves, which can be a few kilometres off in open country.
          features: preferTransitKind(
            featuresFromLabels(basemapLabels(map, ll, STATION_PLACE_RADIUS_M), ll, "station"),
            "rail",
          ),
          kind: "station",
          fallback: fallbackStationName(
            s.doc,
            places.map((p) => p.name),
          ),
          radiusM: s.stationGroupingM,
          language: activeLanguage(),
        });
        setNote(describeChoice(choice, "station"), "suggestion");
        // Close to a stop or station of another project shown on the map: onto it.
        const snapped = snapToOtherProjects(map, ll);
        const [d, id] = addStation(s.doc, snapped ? e.toLocal(s.doc.origin, snapped.lonlat) : at, {
          ...s.stationOpts,
          platformLength: params?.platform_length_m ?? 120,
          name: choice.name,
        });
        const place = (doc: Network) => {
          setDoc(doc);
          setSel({ id });
          setTool("select");
        };
        // Dropped on a track: on its line, turned along it, and the track runs through it (B059 / O53). One change,
        // so one Undo takes it back.
        if (snapped || !s.view) return place(d);
        const view = s.view;
        void e.nearestTrack(ll, pxToM(10)).then(
          (hit) => {
            if (engine.current !== e) return;
            if (!hit || !d.tracks.some((t) => t.id === hit.track)) return place(d);
            const r = stationOnTrack(d, editViewOf(view), id, hit.track, hit.s, local);
            if ("error" in r) {
              place(d);
              return say(tNow("rail.say.stationNotOnTrack", { why: tNow(r.error) }));
            }
            place(r.doc);
            // Moved along the track to where it fits: say how far, as a split does.
            const moved = Math.round(r.movedM ?? 0);
            const onTrack = tNow("rail.say.stationOnTrack");
            setNote(
              moved >= 1 ? `${onTrack} ${tNow("rail.say.stationMoved", { m: moved })}` : onTrack,
              "system",
            );
          },
          () => place(d),
        );
      } else if (s.tool === "track") {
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
      } else if (s.tool === "turnout" || s.tool === "crossover") {
        placeSwitch(e, ll, s.tool === "crossover");
      } else if (s.tool === "changeover") {
        // Only on a track end, where two tracks of different systems meet.
        const te = trackEndAt(ev.point, null);
        if (!te) return say(tNow("layout.rail.changeoverOnEnd"));
        const [d, id] = addChangeover(s.doc, te.x, te.y);
        setDoc(d);
        setSel({ id });
      } else if (s.tool === "signal") {
        // The engine says where on the track a signal clicked there stands.
        void e.signalAnchor(ll, pxToM(15)).then(
          (anchor) => {
            const doc = latest.current.doc;
            if (engine.current !== e || !doc) return;
            if (!anchor) return say(tNow("rail.say.clickTrackSignal"));
            const [d, id] = addSignal(doc, anchor, 1, "main");
            setDoc(d);
            setSel({ id });
          },
          () => undefined,
        );
      } else if (s.tool === "split") {
        const view = s.view;
        if (!view) return;
        // A click on a track splits it there, and the Select tool comes back (Join is a tool of its own).
        void e.nearestTrack(ll, pxToM(10)).then(
          (hit) => {
            const now = latest.current;
            if (engine.current !== e || !now.doc || !now.view) return;
            if (!hit || !now.doc.tracks.some((t) => t.id === hit.track)) {
              flashAt(ll, tNow("rail.edit.clickTrack"));
              return say(tNow("rail.edit.clickTrack"));
            }
            const r = splitTrack(now.doc, editViewOf(now.view), hit.track, hit.s, local, SPLIT_SEARCH_M);
            // Why not, also beside the click: only in Messages it went unseen (Damascus Hijaz, 16 Dec).
            if ("error" in r) flashAt(ll, tNow(r.error));
            editTracks(r, ([a, b]) => {
              const done = tNow("rail.edit.splitDone", { a: a!, b: b! });
              const moved = "error" in r ? 0 : Math.round(r.movedM ?? 0);
              return moved >= 1 ? `${done} ${tNow("rail.edit.splitMoved", { m: moved })}` : done;
            });
            if (!("error" in r)) setTool("select");
          },
          (err: unknown) => say(engineErrorText(err), "error"),
        );
      } else if (s.tool === "select") {
        // An error or warning marker says what it is about; the element it names is selected too.
        const marks = ISSUE_LAYERS.filter((l) => map.getLayer(l));
        const found = marks.length
          ? map.queryRenderedFeatures(
              [
                [ev.point.x - 8, ev.point.y - 8],
                [ev.point.x + 8, ev.point.y + 8],
              ],
              { layers: marks },
            )
          : [];
        const ns = [...new Set(found.map((h) => Number(h.properties?.n)).filter(Number.isInteger))];
        if (ns.length) {
          showIssues(ns, { x: ev.point.x, y: ev.point.y });
          const ref = pickElement(
            s.doc,
            ns.map((n) => s.view?.issues[n]?.ref_id ?? NaN),
            sigs(s.view),
          );
          if (ref) setSel({ id: ref });
          return;
        }
        const box: [[number, number], [number, number]] = [
          [ev.point.x - 5, ev.point.y - 5],
          [ev.point.x + 5, ev.point.y + 5],
        ];
        const layers = HIT_LAYERS.filter((l) => map.getLayer(l));
        const hits = map.queryRenderedFeatures(box, { layers });
        const ref = pickElement(
          s.doc,
          hits.map((h) => Number(h.properties?.ref)),
          sigs(s.view),
        );
        // Shift-click adds a track or station to the selection, or takes it out.
        if (ev.originalEvent?.shiftKey && ref) setSel(toggleInSelection(s.doc, s.sel, ref));
        else setSel(ref ? { id: ref } : null);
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
      if (s.tool !== "crossover") crossFrom = null;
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
      clearTimeout(flashTimer);
      flash?.remove();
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
