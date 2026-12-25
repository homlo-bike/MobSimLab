import { Marker, type MapMouseEvent } from "maplibre-gl";
import { tNow } from "../../../i18n/i18n";
import { engineErrorText } from "../../../i18n/engine";
import { addChangeover, addSignal, addSwitch, pickElement } from "../doc";
import { labelElement } from "../editorDom";
import type { RailEditorEngine } from "../editorEngine";
import { sigs, toggleInSelection } from "../editorState";
import { HIT_LAYERS, ISSUE_LAYERS } from "../mapLayers";
import { editViewOf, splitTrack } from "../trackEdit";
import { addCrossoverBetween, crossoverBetween, type LadderStep } from "../crossoverLink";
import type { LonLat, TrackHit } from "../types";
import type { ClickContext, ClickState } from "./context";

/** How far a split may move from the click to a straight, level stretch, m. */
const SPLIT_SEARCH_M = 300;
/** How long a note beside a click stays on the map, ms. */
const FLASH_MS = 4000;

/**
 * Purpose: the map clicks that place or pick one element: turnouts and crossovers, changeovers, signals, splits and
 * the Select tool's picks, with the note beside a click and the crossover's first track they share.
 * Output: the clicks, `placeSwitch` for the Track tool, and `forgetCrossover` and `dispose` for the editor.
 * Side effects: none until a click; `dispose` takes the last note off the map.
 */
export function elementClicks(c: ClickContext) {
  const {
    map,
    engine,
    latest,
    say,
    setDoc,
    setSel,
    setTool,
    pxToM,
    local,
    startDraft,
    branchOf,
    pendingTurnout,
    trackEndAt,
    showIssues,
    editTracks,
  } = c;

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
  // The first of two separate tracks clicked for a crossover between them: where, and the stretch it may use
  // (the whole track: a crossover may sit on a curve, which the checks judge).
  // After a crossover, the second track, from where the next click goes on with a ladder of crossovers.
  let crossFrom: { track: number; s: number; straight: [number, number]; ladder?: LadderStep } | null = null;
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
  /** A click with the System changeover tool. */
  const changeoverClick = (ev: MapMouseEvent, s: ClickState) => {
    // Only on a track end, where two tracks of different systems meet.
    const te = trackEndAt(ev.point, null);
    if (!te) return say(tNow("layout.rail.changeoverOnEnd"));
    const [d, id] = addChangeover(s.doc, te.x, te.y);
    setDoc(d);
    setSel({ id });
  };
  /** A click with the Signal tool. */
  const signalClick = (e: RailEditorEngine, ll: LonLat) => {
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
  };
  /** A click with the Split track tool. */
  const splitClick = (s: ClickState, e: RailEditorEngine, ll: LonLat) => {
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
  };
  /** A click with the Select and move tool. */
  const selectClick = (ev: MapMouseEvent, s: ClickState) => {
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
  };
  return {
    flashAt,
    placeSwitch,
    changeoverClick,
    signalClick,
    splitClick,
    selectClick,
    /** A crossover's first track is forgotten once another tool is taken. */
    forgetCrossover: () => {
      crossFrom = null;
    },
    /** Takes the last note beside a click off the map. */
    dispose: () => {
      clearTimeout(flashTimer);
      flash?.remove();
    },
  };
}
