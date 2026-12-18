/**
 * A build of only the part of the drawing an edit moves, while a track is drawn or something is dragged. Every
 * step of the pointer built the whole network again (Syria: about half a second for 270 tracks), so the track
 * being drawn, a dragged point or a rotated station followed the pointer a few times a second (Homlo, 18 Dec).
 * The part is the tracks and stations that changed, every track that hangs from them (starts or ends at a
 * station that moved, or at a switch on a track that moved), the tracks those hang from in turn, which place
 * their switches, and every track at a station a moved track reaches, which shape its walls. Built on its own it draws the moved tracks, stations and switches exactly as the whole
 * network does; the rest of the map stays as the last build drew it, and the whole network is built again once
 * the edit ends.
 */
import type { Network, Track } from "./types";

/** What an edit changed: tracks and stations by id, and the stations the changed tracks reached before it. */
export interface ChangedParts {
  tracks: number[];
  stations: number[];
  left?: number[];
}

/** The drawing to build and the features it redraws: those whose `ref` is one of `refs`. */
export interface PartBuild {
  doc: Network;
  refs: number[];
}

/** Above this share of the tracks the part is no cheaper than the whole: the whole network is built. */
const MOST = 0.4;

/**
 * Purpose: the tracks and stations that changed between two states of a drawing, found by object identity
 * (an edit replaces only the objects it changes, `update` in doc.ts).
 * Output: null when anything else changed (a track or station removed, a switch, the origin, the settings):
 * only a whole build draws that right.
 */
export function changedParts(before: Network, after: Network): ChangedParts | null {
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (k === "tracks" || k === "stations") continue;
    const a = (before as unknown as Record<string, unknown>)[k];
    const b = (after as unknown as Record<string, unknown>)[k];
    if (a !== b && JSON.stringify(a) !== JSON.stringify(b)) return null;
  }
  const changed = (was: readonly { id: number }[], now: readonly { id: number }[]) => {
    const old = new Map(was.map((o) => [o.id, o]));
    const ids: number[] = [];
    for (const o of now) if (old.get(o.id) !== o) ids.push(o.id);
    const left = new Set(now.map((o) => o.id));
    // Something removed: what hung from it is drawn by a whole build.
    for (const id of old.keys()) if (!left.has(id)) return null;
    return ids;
  };
  const tracks = changed(before.tracks, after.tracks);
  const stations = changed(before.stations, after.stations);
  if (!tracks || !stations) return null;
  // The stations the changed tracks reached before: one a track left is drawn again without it.
  const was = new Map(before.tracks.map((t) => [t.id, t]));
  const left = new Set<number>();
  for (const id of tracks)
    for (const a of [was.get(id)?.start, was.get(id)?.end]) if (a?.type === "station") left.add(a.station);
  return { tracks, stations, left: [...left] };
}

/**
 * Purpose: the part of the drawing to build for an edit of some tracks and stations.
 * Inputs: the drawing after the edit; the ids of the tracks and stations it changed.
 * Output: the part and the features it redraws, or null when the part is most of the network.
 */
export function partOf(doc: Network, changed: ChangedParts): PartBuild | null {
  const tracks = new Map(doc.tracks.map((t) => [t.id, t]));
  const switches = new Map(doc.switches.map((s) => [s.id, s]));
  // The tracks hanging from each station and from each track (by a switch on it).
  const fromStation = new Map<number, Track[]>();
  const fromTrack = new Map<number, Track[]>();
  const hang = (m: Map<number, Track[]>, k: number, t: Track) => {
    const l = m.get(k);
    if (l) l.push(t);
    else m.set(k, [t]);
  };
  for (const t of doc.tracks)
    for (const a of [t.start, t.end]) {
      if (a?.type === "station") hang(fromStation, a.station, t);
      if (a?.type === "switch") {
        const s = switches.get(a.switch);
        if (s) hang(fromTrack, s.track, t);
      }
    }
  // What moves: the changed tracks, what hangs from them and from the changed stations, and so on down.
  const moved = new Set<number>();
  const move = (t: Track) => {
    if (moved.has(t.id)) return;
    moved.add(t.id);
    for (const d of fromTrack.get(t.id) ?? []) move(d);
  };
  for (const id of changed.tracks) {
    const t = tracks.get(id);
    if (t) move(t);
  }
  for (const id of changed.stations) for (const t of fromStation.get(id) ?? []) move(t);
  // What is built: what moves, and up from it the tracks that place the switches they hang from.
  const built = new Set<number>();
  const stations = new Set<number>(changed.stations);
  const used = new Set<number>();
  const need = (id: number) => {
    const t = tracks.get(id);
    if (!t || built.has(id)) return;
    built.add(id);
    for (const a of [t.start, t.end]) {
      if (a?.type === "station") stations.add(a.station);
      if (a?.type === "switch") {
        used.add(a.switch);
        const s = switches.get(a.switch);
        if (s) need(s.track);
      }
    }
  };
  for (const id of moved) need(id);
  // A station a moved track starts or ends at is drawn with every track there (its end walls open where the
  // tracks leave): built with all of them, and redrawn.
  const stationIds = new Set(doc.stations.map((s) => s.id));
  const touched = new Set<number>([
    ...changed.stations,
    ...(changed.left ?? []).filter((id) => stationIds.has(id)),
  ]);
  for (const id of moved) {
    const t = tracks.get(id)!;
    for (const a of [t.start, t.end]) if (a?.type === "station") touched.add(a.station);
  }
  for (const st of touched) {
    stations.add(st);
    for (const t of fromStation.get(st) ?? []) need(t.id);
  }
  if (built.size > Math.max(8, doc.tracks.length * MOST)) return null;
  // Redrawn: the moved tracks, the switches on them and the stations they touch.
  const refs = new Set<number>([...moved, ...touched]);
  // Every switch on a moved track moves with it, also one no built track hangs from.
  for (const s of doc.switches)
    if (moved.has(s.track)) {
      refs.add(s.id);
      used.add(s.id);
    }
  return {
    doc: {
      ...doc,
      tracks: doc.tracks.filter((t) => built.has(t.id)),
      stations: doc.stations.filter((s) => stations.has(s.id)),
      switches: doc.switches.filter((s) => used.has(s.id)),
      // Nothing the geometry of a quick build draws comes from these.
      lines: [],
      signals: [],
      yards: [],
    },
    refs: [...refs],
  };
}
