/**
 * When the railway checks find no error, the rest of the app can use the drawing. Several times the checks
 * passed a layout that the timetable planner or the simulator then refused or ran badly, with nothing in the
 * checks to say why:
 * - generated signals on the legs of double junctions made every service line fail with "the track layout cannot
 *   be used" (Damascus bug 8), and a siding had no exit signal (bug 15);
 * - trains never left the depots, so lines ran a handful of trips (bug 9; Syria B066 and B070 crashed or
 *   used one storage track);
 * - a trip was refused with "no train: pull-out: ." and no reason (bug 20).
 *
 * For the engine's sample railway of every rail mode and for the Damascus example, when the checks report no
 * error, the check requires that: the topology exported for operations loads in the capacity simulator; the
 * service lines publish; every service line runs trips with at least one train; and every trip that could not
 * run, every line issue and every publish note says why in words.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import * as railSim from "../src/wasm/rail-sim/rail_sim_wasm.js";
import { buildDrawnNetwork } from "../src/features/capacity/drawn";
import { readZip } from "../src/features/gtfs/zip";
import { loadRailEngine } from "../src/features/railways/engine";
import { RAIL_MODES } from "../src/features/railways/modes";
import { addLine, engineLines } from "../src/features/railways/serviceLines";
import type { Network } from "../src/features/railways/types";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const flat = async (points: [number, number][]) => points.map(() => 0);
const wasmFile = (name: string, file: string) =>
  readFileSync(resolve(__dirname, `../src/wasm/${name}/${file}`));

/** A reason that says nothing: empty, or ending in a colon or ": ." (bug 20). */
const empty = (text: string | null | undefined) => !text || !text.trim() || /:\s*\.?\s*$/.test(text.trim());

beforeAll(async () => {
  await railDesign.default({ module_or_path: wasmFile("rail-design", "rail_design_wasm_bg.wasm") });
  await railSim.default({ module_or_path: wasmFile("rail-sim", "rail_sim_wasm_bg.wasm") });
});

/** Purpose: the engine's sample railway of a mode with a service line end to end. */
async function sampleOf(mode: string): Promise<Network> {
  const doc = JSON.parse(railDesign.RailDesigner.sample(mode, 36.28, 33.51)) as Network;
  const engine = await loadRailEngine();
  try {
    return addLine(doc, engine.build(doc, null).train_length_m)[0];
  } finally {
    engine.dispose();
  }
}

const DRAWINGS: [string, () => Promise<Network>][] = [
  ...RAIL_MODES.map(({ id }) => [`sample ${id}`, () => sampleOf(id)] as [string, () => Promise<Network>]),
  [
    "Damascus example",
    async () => {
      const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
      return (JSON.parse(files["data/railway.json"]!) as { doc: Network }).doc;
    },
  ],
];

/** Purpose: what goes wrong downstream of a drawing the checks pass; `checked` false when the checks find errors. */
async function downstream(doc: Network): Promise<{ checked: boolean; wrong: string[] }> {
  const engine = await loadRailEngine();
  const wrong: string[] = [];
  try {
    const view = engine.build(doc, null);
    const errors = view.issues.filter((i) => i.severity === "error" && !i.accepted);
    // A drawing the checks find errors in is no test of this rule.
    if (errors.length) return { checked: false, wrong };

    // The topology for operations loads in the capacity simulator.
    const drawn = await buildDrawnNetwork(doc, loadRailEngine, flat);
    if (typeof drawn === "string") wrong.push(`the simulator cannot be given the drawing: ${drawn}`);
    else
      try {
        new railSim.CapacityRunner(drawn.topology, drawn.lines).free();
      } catch (e) {
        wrong.push(`the capacity simulator refuses the topology: ${String(e)}`);
      }

    // The service lines publish, each runs, and everything refused says why.
    const lines = engineLines(doc);
    expect(lines.length, "service lines").toBeGreaterThan(0);
    let pub;
    try {
      pub = engine.publishLines(lines, "weekday");
    } catch (e) {
      wrong.push(`publishing fails: ${String(e)}`);
    }
    if (pub) {
      for (const l of lines) {
        const r = pub.lines.find((x) => x.id === l.id);
        if (!r) wrong.push(`line ${l.id} has no report`);
        else if (!(r.trains > 0 && r.trips > 0))
          wrong.push(`line ${l.id} runs ${r.trips} trips with ${r.trains} trains: ${r.issues.join("; ")}`);
        for (const u of r?.unplaced ?? [])
          if (empty(u.reason)) wrong.push(`trip ${u.trip} of line ${l.id} could not run: "${u.reason}"`);
        for (const i of r?.issues ?? [])
          if (empty(i)) wrong.push(`line ${l.id} has an issue without words: "${i}"`);
      }
      for (const n of pub.notes) if (empty(n)) wrong.push(`a publish note without words: "${n}"`);
    }
  } finally {
    engine.dispose();
  }
  return { checked: true, wrong };
}

describe("no error in the checks means the planner and the simulator can use the drawing", () => {
  it.each(DRAWINGS)(
    "%s",
    async (_name, make) => {
      const { checked, wrong } = await downstream(await make());
      // The drawings here are meant to be clean.
      expect(checked, "the checks find errors in the drawing").toBe(true);
      expect(wrong).toEqual([]);
    },
    300_000,
  );

  // The planner's own signals, anywhere (a switch leg included, as in bug 8), and generated ones taken away:
  // either the checks say what is wrong, or the planner and the simulator can use the drawing.
  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
  it.each(SEEDS)(
    "regional rail sample with signals moved, seed %i",
    async (seed) => {
      const doc = await sampleOf("regional_rail");
      const engine = await loadRailEngine();
      let view;
      try {
        view = engine.build(doc, null);
      } finally {
        engine.dispose();
      }
      let a = seed * 9301 + 49297;
      const rnd = () => (a = (a * 9301 + 49297) % 233280) / 233280;
      const signals = [...(doc.signals ?? [])];
      const removed = [...(doc.signals_removed ?? [])];
      let id = Math.max(0, ...[...doc.stations, ...doc.tracks, ...doc.switches].map((x) => x.id)) + 1;
      for (let k = 0; k < 3; k++) {
        const facing = rnd() < 0.5 ? 1 : -1;
        const sw = view.switches[Math.floor(rnd() * view.switches.length)];
        const tv = view.tracks[Math.floor(rnd() * view.tracks.length)]!;
        const at =
          sw && rnd() < 0.5
            ? { type: "leg" as const, switch: sw.id, leg: Math.floor(rnd() * 3), x: rnd() * sw.length_m }
            : { type: "track" as const, track: tv.id, line: 0, s: rnd() * tv.length_m };
        signals.push({ id: id++, at, facing, kind: "main", name: "" });
        const g = view.signals[Math.floor(rnd() * view.signals.length)];
        if (g && rnd() < 0.5) removed.push({ at: g.at, facing: g.facing });
      }
      const { wrong } = await downstream({ ...doc, signals, signals_removed: removed });
      expect(wrong).toEqual([]);
    },
    300_000,
  );
});
