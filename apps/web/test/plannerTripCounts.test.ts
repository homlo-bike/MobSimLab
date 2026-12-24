/**
 * The timetable planner's trip counts on two real drawings, and how much a small edit may move them.
 *
 * Planner changes have more than once lost trips on a drawing that nothing in the tests covered: one tram line on
 * its own lost trips (Damascus bug 25), making four storage sidings double took a line from 68 trips to 23 (Syria
 * B073), and on the Syria N1 railway small edits far from a line swung the published trips from 116 to 92 to 112
 * (B092).
 *
 * Pinned trips: the Damascus example and the Syria N1 railway (test/fixtures/syria-n1, the drawing, preferences and
 * own vehicles of the B092 retest) are published as the Publish button does, with the project's design rules,
 * calendar and own vehicles, and each line's weekday trips must stay within a small margin of its pinned figure. A
 * change that is meant to change the figures updates `PINNED` in the same pull request, so the change shows in
 * review. The pins are today's figures, not targets: the Damascus example's drawing is from 18 Nov, before the drawing
 * fixes of bug 25, so most of its planned trips cannot run. Every line must also run at least one trip.
 *
 * Small edits: a track corner point moved 2 m, or a station moved 20 to 40 m along its own platforms (the Mahjah move
 * of B092 was 36 m), where the checks still find no error. The day's trips may change by at most 10 %, a line's by
 * at most 3 trips or 25 %, and no line that ran may stop running.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { readZip } from "../src/features/gtfs/zip";
import { fleetFrom } from "../src/features/fleet/model";
import { setOwnVehicles } from "../src/features/fleet/registry";
import { setProjectServiceDay } from "../src/features/journey-planner/network";
import { loadRailEngine } from "../src/features/railways/engine";
import { railValues, setProjectRailRules } from "../src/features/railways/projectRules";
import type { Network } from "../src/features/railways/types";
import { dayEngineLines, publishOptionsFrom } from "../src/features/timetables/railPublish";
import { calendarFrom, serviceDayFor } from "../src/workspace/calendar";
import {
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  type PreferencesDoc,
  switchChoiceFrom,
} from "../src/workspace/preferences";

const EXAMPLE = resolve(__dirname, "../../../examples/projects/damascus-tram-and-bus-network.mslab");
const N1 = resolve(__dirname, "fixtures/syria-n1");
const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as unknown;

/** A project as the planner sees it: the railway, its preferences and its own vehicles. */
interface Project {
  railway: Network;
  prefs: PreferencesDoc | null;
  fleet: unknown;
}

const PROJECTS: Record<string, () => Promise<Project>> = {
  "Damascus example": async () => {
    const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
    const doc = (name: string) => (JSON.parse(files[`data/${name}.json`]!) as { doc: unknown }).doc;
    return { railway: doc("railway") as Network, prefs: doc("preferences") as PreferencesDoc, fleet: null };
  },
  "Syria N1": async () => ({
    railway: json(`${N1}/railway.json`) as Network,
    prefs: json(`${N1}/preferences.json`) as PreferencesDoc,
    fleet: json(`${N1}/fleet.json`),
  }),
};

/** Weekday trips per line name, as published on the current planner. Update with a change that is meant to move them. */
const PINNED: Record<string, Record<string, number>> = {
  // T4 14 → 11 (Dec 2026): the PESA Swing that runs the Damascus trams got an estimated empty mass (44.4 t) in place
  // of the mode default, with no change to the drawing.
  "Damascus example": { T1: 130, T2: 1, T3: 2, T4: 11, T5: 30 },
  // Syria N1: 19 intercity trips, not 27, since a train is reused only for a line with the same train: the 8 more
  // were run by 71 m units taken out as 179 m intercity trains (Webtop retest 2026-12-10).
  // IC1c 5 → 10 (Dec 2026): the CAF Class 195/1 that runs R1, R3 and S1 got its standing places (capacity 204 → 268),
  // so its planned load and mass grew, and the planner now publishes 10 IC1c trips with no change to the drawing.
  // R1 17 → 16, R3 22 → 21, S1 57 → 59, IC1b 6 → 5, IC1c 10 → 8 (Dec 2026, B092 retest): the planner's repair step
  // now tries every line that runs short each round and keeps the best day it finds, 117 trips in all where it ran 116.
  // IC1a 8 → 9, R1 16 → 21, R3 21 → 18, S1 59 → 64, IC1c 8 → 11 (Dec 2026): depot runs keep off the track the
  // lines' trains run the other way (the Damascus lost trips), 128 trips in all where it ran 117. R3 shares its track
  // with R1, S1 and IC1c, which run 13 more trips: 2 more R3 trips find no free slot, and 1 more finds no train
  // back in time on the sidings t116 and t119, whose trains now run more of R1's and S1's trips.
  "Syria N1": { IC1a: 9, R1: 21, R3: 18, S1: 64, IC1b: 5, IC1c: 11 },
};

/** A small edit: what it is, and the railway it gives. */
interface Edit {
  what: string;
  apply: (doc: Network) => Network;
}

/** Purpose: move station `name` by `m` metres along its platforms (its rotation). */
const moveStation = (name: string, m: number): Edit => ({
  what: `${name} moved ${m} m along its platforms`,
  apply: (doc) => {
    const out = structuredClone(doc);
    const s = out.stations.find((x) => x.name === name);
    if (!s) throw new Error(`no station ${name}`);
    const a = (((s as { rotation_deg?: number }).rotation_deg ?? 0) * Math.PI) / 180;
    s.x += m * Math.cos(a);
    s.y += m * Math.sin(a);
    return out;
  },
});

/** Purpose: move corner point `k` of track `id` by 2 m. */
const movePoint = (id: number, k: number): Edit => ({
  what: `corner point ${k} of track ${id} moved 2 m`,
  apply: (doc) => {
    const out = structuredClone(doc);
    const p = out.tracks.find((t) => t.id === id)?.points[k];
    if (!p) throw new Error(`no point ${k} on track ${id}`);
    p.x += 2;
    return out;
  },
});

const EDITS: Record<string, Edit[]> = {
  "Damascus example": [moveStation("Sbeneh", 28), movePoint(136, 2)],
  "Syria N1": [moveStation("Al Kiswah", -25), moveStation("Mahjah", -36), movePoint(71, 71)],
};

/** Lines that run no trip today on the pinned drawings, with why. Once one runs, the test fails until it is removed. */
const KNOWN_NOT_RUNNING: Record<string, string> = {};

/**
 * Small edits known to swing the trips today, with why. Each must still swing them: once fixed, the test fails until
 * its entry is removed.
 */
const KNOWN_OPEN: Record<string, string> = {
  "Syria N1: Al Kiswah moved -25 m along its platforms":
    "B092: the day goes from 117 to 96 trips; R1 Damascus Qadam – Daraa from 16 to 11 and R3 from 21 to 14.",
};

beforeAll(async () => {
  await railDesign.default({
    module_or_path: readFileSync(resolve(__dirname, "../src/wasm/rail-design/rail_design_wasm_bg.wasm")),
  });
});

afterEach(() => {
  setOwnVehicles([]);
  setProjectRailRules(null);
  setProjectServiceDay(null);
});

/**
 * Purpose: publish the railway's weekday as the Publish button does, with the project's rules, calendar and own
 * vehicles. Output: trips per line name, or null when the checks find an error in the drawing (no test).
 */
async function weekdayTrips(p: Project): Promise<Record<string, number> | null> {
  setOwnVehicles(p.fleet ? fleetFrom(p.fleet).vehicles : []);
  setProjectRailRules({
    values: railValues(designValuesFrom(p.prefs), designTextsFrom(p.prefs), delaysFrom(p.prefs)),
    switchChoice: switchChoiceFrom(p.prefs),
  });
  const cal = calendarFrom(p.prefs);
  setProjectServiceDay(serviceDayFor(cal, "weekday"));
  const engine = await loadRailEngine();
  try {
    const view = engine.build(p.railway, null);
    if (view.issues.some((i) => i.severity === "error" && !i.accepted)) return null;
    const lines = dayEngineLines(p.railway, "weekday", cal, p.prefs?.values);
    const pub = await engine.publishLines(lines, "weekday", publishOptionsFrom(p.prefs?.values));
    const out: Record<string, number> = {};
    for (const l of lines) out[l.name] = pub.lines.find((x) => x.id === l.id)?.trips ?? 0;
    return out;
  } finally {
    engine.dispose();
  }
}

/** Purpose: what moved too far between two publishes of nearly the same drawing. */
function swings(before: Record<string, number>, after: Record<string, number>): string[] {
  const out: string[] = [];
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const [a, b] = [sum(before), sum(after)];
  if (Math.abs(b - a) > 0.1 * a) out.push(`the day: ${a} → ${b} trips`);
  for (const [line, n] of Object.entries(before)) {
    const m = after[line] ?? 0;
    if (n > 0 && m === 0) out.push(`${line} stops running (${n} → 0 trips)`);
    else if (Math.abs(m - n) > Math.max(3, 0.25 * n)) out.push(`${line}: ${n} → ${m} trips`);
  }
  return out;
}

describe("the planner's trip counts are pinned on two real drawings", () => {
  it.each(Object.keys(PROJECTS))(
    "%s",
    async (name) => {
      const trips = await weekdayTrips(await PROJECTS[name]!());
      expect(trips, "the checks find errors in the drawing").not.toBeNull();
      const off = Object.entries(PINNED[name]!).flatMap(([line, pinned]) => {
        const n = trips![line];
        return n === undefined || Math.abs(n - pinned) > Math.max(2, 0.1 * pinned)
          ? [`${line}: pinned ${pinned}, now ${n ?? "no line"}`]
          : [];
      });
      expect(Object.keys(trips!).sort(), "the lines").toEqual(Object.keys(PINNED[name]!).sort());
      // If the change is meant to move these, update PINNED with the new figures.
      expect(off).toEqual([]);
      // Every line runs, apart from the known open ones.
      const idle = Object.keys(trips!).filter((line) => trips![line] === 0);
      const known = Object.keys(KNOWN_NOT_RUNNING).filter((k) => k.startsWith(`${name}: `));
      expect(idle.map((line) => `${name}: ${line}`).sort(), "lines that run no trip").toEqual(known.sort());
    },
    300_000,
  );
});

describe("a small edit does not swing the planned trips", () => {
  const cases = Object.entries(EDITS).flatMap(([name, edits]) =>
    edits.map((e) => [`${name}: ${e.what}`, name, e] as const),
  );

  it.each(cases)(
    "%s",
    async (_label, name, { what, apply }) => {
      const p = await PROJECTS[name]!();
      const before = await weekdayTrips(p);
      const after = await weekdayTrips({ ...p, railway: apply(p.railway) });
      expect(before).not.toBeNull();
      // An edit the checks refuse tests nothing; the edits here are chosen to pass them.
      expect(after, `the checks find errors after: ${what}`).not.toBeNull();
      const moved = swings(before!, after!);
      const known = KNOWN_OPEN[`${name}: ${what}`];
      if (known) expect(moved, `known open, ${known} Remove it from KNOWN_OPEN once fixed.`).not.toEqual([]);
      else expect(moved, what).toEqual([]);
    },
    600_000,
  );

  it("every known open swing names an edit that is tested", () => {
    const tested = cases.map(([label]) => label);
    for (const k of Object.keys(KNOWN_OPEN)) expect(tested, k).toContain(k);
  });

  it("the swing rule sees the B092 swings", () => {
    // The published trips of B092: 116 before the Homs edits, 92 after them, 112 after the Mahjah move.
    const s116 = { IC1a: 15, R1: 16, R3: 22, S1: 55, IC1b: 2, IC1c: 6 };
    const s92 = { IC1a: 4, R1: 10, R3: 21, S1: 41, IC1b: 4, IC1c: 12 };
    const s112 = { IC1a: 15, R1: 18, R3: 21, S1: 51, IC1b: 1, IC1c: 6 };
    expect(swings(s116, s92)).toEqual(
      expect.arrayContaining(["the day: 116 → 92 trips", "IC1a: 15 → 4 trips"]),
    );
    expect(swings(s92, s112)).toEqual(expect.arrayContaining(["IC1a: 4 → 15 trips"]));
    expect(swings(s116, s116)).toEqual([]);
  });
});
