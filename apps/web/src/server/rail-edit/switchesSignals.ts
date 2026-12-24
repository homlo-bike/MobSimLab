/**
 * The railway changes for agents that put switches, crossovers, slips, signals and system changeover points on
 * the tracks (`railEdit.ts`, `railwayChange`).
 */
import {
  addCrossoverBetween,
  crossoverBetween,
  type LadderStep,
} from "../../features/railways/crossoverLink";
import {
  addChangeover,
  addSignal,
  addSwitch,
  resetSignals,
  update,
  updateChangeover,
  updateSignal,
} from "../../features/railways/doc";
import { trainById } from "../../features/railways/serviceLines";
import type { Changeover, LonLat, RailEngine, RailMode, TrackHit } from "../../features/railways/types";
import type { RailEditAsk } from "../railEdit";
import { type Change, local } from "./common";

/**
 * Purpose: refuse a switch aimed at an abandoned track. Abandoned tracks are drawn only, so the nearest track in use
 * was taken instead, up to 30 m away (Syria, 23 Dec: two turnouts meant for abandoned track 688 went onto track 966).
 * Inputs: the engine after a build, the point, the track in use found there, and how the point is named.
 * Side effects: throws when an abandoned track is nearer to the point than the track in use, or the only one.
 */
function notAbandoned(e: RailEngine, at: LonLat, hit: TrackHit | null, what: string): void {
  const gone = e.nearestAbandoned?.(at, 30);
  if (!gone || (hit && hit.distance <= gone.distance)) return;
  throw new Error(
    `${what} is on abandoned track ${gone.track}, which is drawn only and takes no switches: ` +
      `change its construction (change_rail_track) first, or give a point on a track in use`,
  );
}

/**
 * Purpose: a system changeover point with the name, systems and vehicles an agent gave; an empty list clears the
 * systems or vehicles (then those of the tracks that join there may pass).
 */
function changeoverProps(
  c: Changeover,
  ask: { name?: string; modes?: RailMode[]; vehicles?: string[] },
): Changeover {
  const out: Changeover = { ...c, ...(ask.name !== undefined ? { name: ask.name.trim() } : {}) };
  if (ask.modes !== undefined) {
    if (ask.modes.length) out.modes = [...new Set(ask.modes)];
    else delete out.modes;
  }
  if (ask.vehicles !== undefined) {
    for (const v of ask.vehicles)
      if (!trainById(v))
        throw new Error(`no train "${v}" in the catalogue; check_railway's builds_with lists them`);
    if (ask.vehicles.length) out.vehicles = [...new Set(ask.vehicles)];
    else delete out.vehicles;
  }
  return out;
}

/** Purpose: put a switch on a track near a point: a turnout, a double junction (a turnout on single track) or a crossover on straight double track. Side effects: sets the change's railway and the switch made. */
export function addSwitchChange(ch: Change, ask: Extract<RailEditAsk, { action: "add_switch" }>): void {
  const view = ch.e.build(ch.doc, null);
  const hit = ch.e.nearestTrack(ask.near, 30);
  notAbandoned(ch.e, ask.near, hit, "near");
  if (!hit || !ch.doc.tracks.some((t) => t.id === hit.track))
    throw new Error("no track within 30 m of near: give a point on a drawn track");
  const crossover = ask.kind === "crossover" || ask.kind === "scissors";
  if (!hit.straight && crossover) throw new Error("a crossover needs a straight stretch of double track");
  const trackMode = view.tracks.find((t) => t.id === hit.track)?.mode ?? ch.doc.mode;
  const catalogue = view.modes[trackMode];
  const turnouts = catalogue?.turnouts ?? view.turnouts;
  const element = ask.element ?? catalogue?.params.default_turnout ?? view.params.default_turnout ?? "";
  if (ask.element && !turnouts.some((t) => t.id === ask.element))
    throw new Error(
      `no turnout "${ask.element}" for ${trackMode}; the catalogue has: ${turnouts.map((t) => t.id).join(", ")}`,
    );
  if (crossover) {
    if (hit.tracks !== 2) throw new Error("a crossover needs double track");
    const t = turnouts.find((x) => x.id === element);
    const len = t ? 2 * (t.length_a_m ?? 0) + hit.spacing * (t.crossing_ratio_n ?? 0) : 0;
    const g = view.tracks.find((x) => x.id === hit.track);
    const [from, to] = hit.straight_m ?? [-Infinity, Infinity];
    const lo = Math.max(g?.spread_m[0] ?? -Infinity, from);
    const hi = Math.min(g ? g.length_m - g.spread_m[1] : Infinity, to) - len;
    if (hi < lo)
      throw new Error(
        `the crossover needs ${Math.ceil(len)} m of straight parallel track; there are ${Math.max(0, Math.floor(hi + len - lo))} m here`,
      );
    const [d, id] = addSwitch(ch.doc, {
      kind: ask.kind,
      track: hit.track,
      s: Math.min(Math.max(hit.s - len / 2, lo), hi),
      element,
      side: 1,
    });
    ch.doc = d;
    ch.made = id;
  } else {
    const kind = ask.kind === "double_junction" && hit.tracks !== 2 ? "turnout" : ask.kind;
    const [d, id] = addSwitch(ch.doc, {
      kind,
      track: hit.track,
      s: hit.s,
      element,
      side: ask.side ?? (hit.side >= 0 ? 1 : -1),
    });
    ch.doc = d;
    ch.made = id;
  }
  if (ask.note) ch.doc = update(ch.doc, "switches", ch.made, (w) => ({ ...w, note: ask.note }));
}

/** Purpose: put a crossover between separate tracks side by side, or a ladder across several, as the Crossover tool does. Side effects: sets the change's railway and the crossovers made. */
export function addCrossoversChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "add_crossovers" }>,
): void {
  // A crossover between two separate tracks side by side, or a ladder across several, as the Crossover tool
  // makes them: a point on each track in order, the first crossover centred on the first point.
  if (ask.near.length < 2) throw new Error("near needs a point on each of at least two tracks");
  const view = ch.e.build(ch.doc, null);
  const hits = ask.near.map((p, i) => {
    const hit = ch.e.nearestTrack(p, 30);
    notAbandoned(ch.e, p, hit, `near[${i}]`);
    if (!hit || !ch.doc.tracks.some((t) => t.id === hit.track))
      throw new Error(`no track within 30 m of near[${i}]: give a point on a drawn track`);
    if (hit.tracks !== 1)
      throw new Error(`near[${i}] is on a double track: use add_rail_switch with kind crossover there`);
    if (!hit.straight) throw new Error(`near[${i}] is on a curve: a crossover needs straight track`);
    return hit;
  });
  if (new Set(hits.map((h) => h.track)).size !== hits.length)
    throw new Error("near names a track more than once: give one point on each track, in order");
  const first = view.tracks.find((t) => t.id === hits[0]!.track);
  const trackMode = first?.mode ?? ch.doc.mode;
  const catalogue = view.modes[trackMode];
  const turnouts = catalogue?.turnouts ?? view.turnouts;
  const element = ask.element ?? catalogue?.params.default_turnout ?? view.params.default_turnout ?? "";
  const turnout = turnouts.find((t) => t.id === element);
  if (!turnout?.length_a_m || !turnout.crossing_ratio_n)
    throw new Error(
      `no turnout "${element}" with its lengths for ${trackMode}; the catalogue has: ${turnouts.map((t) => t.id).join(", ")}`,
    );
  const a = turnout.length_a_m;
  const shape = {
    a,
    b: Math.max(0, (turnout.total_length_m ?? 2 * a) - a),
    n: turnout.crossing_ratio_n,
  };
  const within = (id: number, st: [number, number] | null | undefined): [number, number] => {
    const length = view.tracks.find((t) => t.id === id)?.length_m ?? Infinity;
    return [Math.max(0, st?.[0] ?? 0), Math.min(length, st?.[1] ?? length)];
  };
  const line = (id: number) =>
    (view.tracks.find((t) => t.id === id)?.centre ?? []).map((ll) => local(ch, ll));
  let from = { s: hits[0]!.s, ladder: null as LadderStep | null };
  const links: number[] = [];
  for (let i = 1; i < hits.length; i++) {
    const ha = hits[i - 1]!;
    const hb = hits[i]!;
    const plan = crossoverBetween(
      line(ha.track),
      from.s,
      within(ha.track, ha.straight_m),
      line(hb.track),
      within(hb.track, hb.straight_m),
      shape,
      from.ladder,
    );
    if (!plan.ok)
      throw new Error(
        `crossover ${i} (near[${i - 1}] to near[${i}]): ` +
          (plan.why === "notParallel"
            ? "the tracks are not parallel there (within 1°)"
            : plan.why === "tooClose"
              ? `the tracks are ${plan.spacing.toFixed(1)} m apart, too close for two turnouts of this kind`
              : `it needs ${plan.need} m of straight parallel track; there are ${plan.have} m`),
      );
    const ta = ch.doc.tracks.find((t) => t.id === ha.track)!;
    const [d, made] = addCrossoverBetween(ch.doc, ta, hb.track, plan, element);
    ch.doc = d;
    links.push(made.link);
    for (const id of [made.a, made.b])
      if (ask.note) ch.doc = update(ch.doc, "switches", id, (w) => ({ ...w, note: ask.note }));
    from = { s: plan.next.s, ladder: { from: plan.next.s, way: plan.next.way } };
  }
  ch.made = links[0]!;
  ch.madeIds = links;
}

/** Purpose: change a switch's element, side, direction, place or note. Side effects: sets the change's railway and what it made. */
export function changeSwitchChange(ch: Change, ask: Extract<RailEditAsk, { action: "change_switch" }>): void {
  const sw = ch.doc.switches.find((w) => w.id === ask.switch);
  if (!sw) throw new Error(`the railway has no switch ${ask.switch}`);
  if (
    sw.kind === "merge" &&
    (ask.side !== undefined ||
      ask.direction !== undefined ||
      ask.flip !== undefined ||
      ask.along_m !== undefined)
  )
    throw new Error(
      "a merge sits at its double track's end, where its single track carries on: only its element and note change",
    );
  ch.doc = update(ch.doc, "switches", ask.switch, (w) => ({
    ...w,
    ...(ask.element !== undefined ? { element: ask.element } : {}),
    ...(ask.side !== undefined ? { side: ask.side } : {}),
    ...(ask.direction !== undefined ? { direction: ask.direction } : {}),
    ...(ask.flip !== undefined ? { flip: ask.flip } : {}),
    ...(ask.along_m !== undefined ? { s: Math.max(0, ask.along_m) } : {}),
    ...(ask.note !== undefined ? { note: ask.note } : {}),
  }));
  ch.made = ask.switch;
}

/** Purpose: put a signal on a track near a point. Side effects: sets the change's railway and the signal made. */
export function addSignalChange(ch: Change, ask: Extract<RailEditAsk, { action: "add_signal" }>): void {
  ch.e.build(ch.doc, null);
  const at = ch.e.signalAnchor(ask.near, 30);
  if (!at) throw new Error("no track within 30 m of near: give a point on a drawn track");
  const [d, id] = addSignal(ch.doc, at, ask.facing ?? 1, ask.kind ?? "main");
  ch.doc = updateSignal(d, id, (x) => ({
    ...x,
    ...(ask.name !== undefined ? { name: ask.name } : {}),
    ...(ask.speed_kmh !== undefined ? { speed_kmh: ask.speed_kmh } : {}),
  }));
  ch.made = id;
}

/** Purpose: change or move a signal. Side effects: sets the change's railway and what it made. */
export function changeSignalChange(ch: Change, ask: Extract<RailEditAsk, { action: "change_signal" }>): void {
  const view = ch.e.build(ch.doc, null);
  const known =
    ch.doc.signals?.some((x) => x.id === ask.signal) || view.signals.some((x) => x.id === ask.signal);
  if (!known) throw new Error(`the railway has no signal ${ask.signal}`);
  const at = ask.near ? ch.e.signalAnchor(ask.near, 30) : null;
  if (ask.near && !at) throw new Error("no track within 30 m of near: give a point on a drawn track");
  ch.doc = updateSignal(
    ch.doc,
    ask.signal,
    (x) => ({
      ...x,
      ...(at ? { at } : {}),
      ...(ask.kind !== undefined ? { kind: ask.kind } : {}),
      ...(ask.facing !== undefined ? { facing: ask.facing } : {}),
      ...(ask.name !== undefined ? { name: ask.name } : {}),
      ...(ask.speed_kmh !== undefined ? { speed_kmh: ask.speed_kmh } : {}),
    }),
    view.signals,
  );
  ch.made = ask.signal;
}

/** Purpose: put the signals back to the ones the engine places. Side effects: sets the change's railway. */
export function resetSignalsChange(ch: Change): void {
  ch.doc = resetSignals(ch.doc);
}

/** Purpose: put a slip on a diamond crossing, or take it off. Side effects: sets the change's railway. */
export function setSlipChange(ch: Change, ask: Extract<RailEditAsk, { action: "set_slip" }>): void {
  const view = ch.e.build(ch.doc, null);
  const c = view.crossings.find((x) => x.id === ask.crossing && x.kind === "diamond");
  if (!c)
    throw new Error(
      `no diamond crossing "${ask.crossing}"; the diamonds are: ${
        view.crossings
          .filter((x) => x.kind === "diamond")
          .map((x) => x.id)
          .join(", ") || "none"
      }`,
    );
  if (ask.element && !view.slip_elements.some((x) => x.id === ask.element))
    throw new Error(
      `no slip "${ask.element}" in the catalogue; it has: ${view.slip_elements.map((x) => x.id).join(", ")}`,
    );
  const slips = (ch.doc.slips ?? []).filter((x) => x.crossing !== ask.crossing);
  ch.doc = {
    ...ch.doc,
    slips: [
      ...slips,
      ...(ask.element
        ? [
            {
              crossing: ask.crossing,
              element: ask.element,
              ...(ask.side !== undefined ? { side: ask.side } : {}),
            },
          ]
        : []),
    ],
  };
}

/** Purpose: put a system changeover point on a track near a point. Side effects: sets the change's railway and the point made. */
export function addChangeoverChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "add_changeover" }>,
): void {
  const [x, y] = local(ch, ask.near);
  const [d, id] = addChangeover(ch.doc, x, y);
  ch.doc = updateChangeover(d, id, (c) => changeoverProps(c, ask));
  ch.made = id;
}

/** Purpose: change or move a system changeover point. Side effects: sets the change's railway and what it made. */
export function changeChangeoverChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "change_changeover" }>,
): void {
  const c = ch.doc.changeovers?.find((o) => o.id === ask.changeover);
  if (!c)
    throw new Error(
      `the railway has no system changeover point ${ask.changeover}; its changeover points are: ${(ch.doc.changeovers ?? []).map((o) => `${o.id}${o.name ? ` ${o.name}` : ""}`).join(", ") || "none"}`,
    );
  const at = ask.near ? local(ch, ask.near) : null;
  ch.doc = updateChangeover(ch.doc, c.id, (o) => ({
    ...changeoverProps(o, ask),
    ...(at ? { x: at[0], y: at[1] } : {}),
  }));
  ch.made = c.id;
}
