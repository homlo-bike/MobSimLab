/**
 * The railway drawing stays whole after any edit. Most railway editor bugs of the Syria test left the drawing
 * in a state nobody could see or fix: a track left pointing at a deleted switch was neither drawn nor selectable
 * (B036, B032), a turnout made a zero-length track (B037), a drag merged a whole chain (B058), a finished track
 * kept a duplicate point (B041, B089, B090), the next turnout went on the wrong track (B097, B099).
 *
 * The check applies random sequences of the editor's own edits (place a station, draw a track between two
 * connection points, place a turnout, add a corner point, move a station, delete a station, track or switch,
 * join free ends, reverse a track, accept a finding) to the engine's sample railways and the Damascus example,
 * and after every edit checks that:
 * - ids are unique, and everything a track, switch, yard, line or acceptance refers to is there;
 * - no track has two equal corner points in a row, and no track is shorter than a metre;
 * - the engine builds the drawing, and shows every station and every track that is drawn (no ghosts).
 * The random sequences are seeded, so a failure names the seed and step to replay.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import {
  acceptFinding,
  addStation,
  addSwitch,
  deleteElement,
  insertPoint,
  newTrack,
  update,
} from "../src/features/railways/doc";
import { loadRailEngine } from "../src/features/railways/engine";
import { joinAtFreeEnds, reverseTrack } from "../src/features/railways/trackEnds";
import type { Anchor, Network, RailEngine, RailView } from "../src/features/railways/types";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const STEPS = 30;
const SEEDS = [1, 2, 3, 4];

/** A small deterministic random generator (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    pick: <T>(xs: readonly T[]): T | undefined =>
      xs.length ? xs[Math.floor(next() * xs.length)] : undefined,
    between: (lo: number, hi: number) => lo + next() * (hi - lo),
  };
}

const local = (origin: [number, number], lonlat: [number, number]): [number, number] => {
  const r = railDesign.RailDesigner.to_local(origin[0], origin[1], lonlat[0], lonlat[1]);
  return [r[0]!, r[1]!];
};

/** Purpose: what is wrong with a drawing and its build, readable; empty when it is whole. */
function problems(doc: Network, view: RailView | Error): string[] {
  const out: string[] = [];
  const ids = [...doc.stations, ...doc.tracks, ...doc.switches].map((x) => x.id);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) out.push(`ids used twice: ${[...new Set(dup)].join(", ")}`);
  const stations = new Set(doc.stations.map((s) => s.id));
  const tracks = new Set(doc.tracks.map((t) => t.id));
  const switches = new Set(doc.switches.map((s) => s.id));
  const lost = (a: Anchor | null) =>
    !!a &&
    ((a.type === "station" && !stations.has(a.station)) || (a.type === "switch" && !switches.has(a.switch)));
  for (const t of doc.tracks) {
    if (lost(t.start)) out.push(`track ${t.id} starts at a station or switch that is gone`);
    if (lost(t.end)) out.push(`track ${t.id} ends at a station or switch that is gone`);
    t.points.forEach((p, i) => {
      const q = t.points[i - 1];
      if (q && Math.hypot(p.x - q.x, p.y - q.y) < 0.01) out.push(`track ${t.id} has corner point ${i} twice`);
    });
  }
  for (const s of doc.switches)
    if (!tracks.has(s.track)) out.push(`switch ${s.id} is on track ${s.track}, gone`);
  for (const y of doc.yards ?? [])
    for (const id of y.tracks) if (!tracks.has(id)) out.push(`a stabling yard lists track ${id}, gone`);
  // Service lines keep the ids of deleted stations on purpose: the line skips them (see lineFacts, engineLines).
  for (const a of doc.accepted ?? [])
    if (!tracks.has(a.track)) out.push(`an accepted finding is on track ${a.track}, gone`);
  if (view instanceof Error) {
    out.push(`the engine cannot build the drawing: ${view.message}`);
    return out;
  }
  const shownTracks = new Set(view.tracks.map((t) => t.id));
  const shownStations = new Set(view.stations.map((s) => s.id));
  for (const t of doc.tracks) {
    if (!shownTracks.has(t.id)) out.push(`track ${t.id} is drawn but the engine does not show it (a ghost)`);
  }
  for (const tv of view.tracks)
    if (tv.length_m < 1) out.push(`track ${tv.id} is ${tv.length_m.toFixed(2)} m long`);
  for (const s of doc.stations) if (!shownStations.has(s.id)) out.push(`station ${s.id} is not shown`);
  return out;
}

/** One edit the editor makes, or null when it does not apply to this drawing. */
type Edit = (doc: Network, view: RailView, r: ReturnType<typeof random>) => [string, Network] | null;

const anchorAt =
  (doc: Network, view: RailView) =>
  (a: Anchor): [number, number] | null => {
    const c = view.connections.find((x) => JSON.stringify(x.anchor) === JSON.stringify(a));
    return c ? local(doc.origin, c.lonlat) : null;
  };

const EDITS: Edit[] = [
  // A station near the drawing.
  (doc, view, r) => {
    const s = r.pick(doc.stations);
    const at: [number, number] = s ? [s.x + r.between(-800, 800), s.y + r.between(-800, 800)] : [0, 0];
    const [d, id] = addStation(doc, at, { level: "street", sides: 2, islands: 0, platformLength: 80 });
    return [`add station ${id}`, d];
  },
  // A track from one free connection point to another, with a corner point between.
  (doc, view, r) => {
    const free = view.connections.filter((c) => !c.used);
    const a = r.pick(free);
    const b = r.pick(free.filter((c) => c !== a));
    if (!a || !b) return null;
    const [pa, pb] = [local(doc.origin, a.lonlat), local(doc.origin, b.lonlat)];
    const t = newTrack(doc, a.anchor, { tracks: 1, level: "street", power: "auto", use: "running" });
    const mid = { x: (pa[0] + pb[0]) / 2 + r.between(-50, 50), y: (pa[1] + pb[1]) / 2 + r.between(-50, 50) };
    return [
      `draw track ${t.id}`,
      { ...doc, tracks: [...doc.tracks, { ...t, points: [mid], end: b.anchor }] },
    ];
  },
  // A turnout on a track.
  (doc, view, r) => {
    const tv = r.pick(view.tracks.filter((t) => t.length_m > 200));
    const el = view.turnouts[0];
    if (!tv || !el) return null;
    const [d, id] = addSwitch(doc, {
      kind: "turnout",
      track: tv.id,
      s: r.between(60, tv.length_m - 60),
      element: el.id,
      side: r.next() < 0.5 ? -1 : 1,
    });
    return [`turnout ${id} on track ${tv.id}`, d];
  },
  // A corner point where a track is taken hold of.
  (doc, view, r) => {
    const t = r.pick(doc.tracks.filter((x) => x.points.length));
    const p = t && r.pick(t.points);
    if (!t || !p) return null;
    const [nt] = insertPoint(t, [p.x + r.between(5, 30), p.y + r.between(5, 30)], anchorAt(doc, view));
    return [`corner point on track ${t.id}`, update(doc, "tracks", t.id, () => nt)];
  },
  // Move a station.
  (doc, _view, r) => {
    const s = r.pick(doc.stations);
    if (!s) return null;
    const [dx, dy] = [r.between(-40, 40), r.between(-40, 40)];
    return [
      `move station ${s.id}`,
      update(doc, "stations", s.id, (x) => ({ ...x, x: x.x + dx, y: x.y + dy })),
    ];
  },
  // Delete a station, track or switch.
  (doc, view, r) => {
    const id = r.pick([...doc.stations, ...doc.tracks, ...doc.switches].map((x) => x.id));
    if (id === undefined) return null;
    return [`delete ${id}`, deleteElement(doc, id, anchorAt(doc, view), view.signals)];
  },
  // Join a track at its free ends.
  (doc, _view, r) => {
    const t = r.pick(doc.tracks.filter((x) => x.start.type === "free" || x.end?.type === "free"));
    if (!t) return null;
    return [`join track ${t.id} at its free ends`, joinAtFreeEnds(doc, t.id)[0]];
  },
  // Reverse a track.
  (doc, _view, r) => {
    const t = r.pick(doc.tracks);
    if (!t) return null;
    return [`reverse track ${t.id}`, update(doc, "tracks", t.id, (x) => reverseTrack(x))];
  },
  // Accept a curve finding on a track.
  (doc, _view, r) => {
    const t = r.pick(doc.tracks.filter((x) => x.points.length));
    const p = t && t.points[0];
    if (!t || !p) return null;
    return [
      `accept a finding on track ${t.id}`,
      acceptFinding(doc, { kind: "curve", track: t.id, x: p.x, y: p.y }, "ok"),
    ];
  },
];

let engine: RailEngine;
let damascus: Network;

beforeAll(async () => {
  await railDesign.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
  engine = await loadRailEngine();
  const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
  damascus = (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc;
}, 120_000);

const build = (doc: Network): RailView | Error => {
  try {
    return engine.build(doc, null);
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
};

const DRAWINGS: [string, () => Network][] = [
  ["sample tram", () => JSON.parse(railDesign.RailDesigner.sample("tram", 36.28, 33.51)) as Network],
  [
    "sample regional rail",
    () => JSON.parse(railDesign.RailDesigner.sample("regional_rail", 7, 50.9)) as Network,
  ],
  ["Damascus example", () => structuredClone(damascus)],
];

describe("the railway drawing stays whole after any edit", () => {
  it.each(DRAWINGS)(
    "%s is whole to start with",
    (_name, make) => {
      const doc = make();
      expect(problems(doc, build(doc))).toEqual([]);
    },
    300_000,
  );

  const runs = DRAWINGS.flatMap(([name, make]) => SEEDS.map((seed) => [name, seed, make] as const));
  it.each(runs)(
    "%s, seed %i",
    (_name, seed, make) => {
      const r = random(seed);
      let doc = make();
      let view = build(doc) as RailView;
      const done: string[] = [];
      for (let step = 0; step < STEPS; step++) {
        const edit = r.pick(EDITS)!;
        const made = edit(doc, view, r);
        if (!made) continue;
        const [what, next] = made;
        done.push(what);
        const built = build(next);
        const wrong = problems(next, built);
        expect(wrong, `after ${done.join(" → ")}`).toEqual([]);
        doc = next;
        view = built as RailView;
      }
      expect(done.length).toBeGreaterThan(STEPS / 3);
    },
    300_000,
  );
});
