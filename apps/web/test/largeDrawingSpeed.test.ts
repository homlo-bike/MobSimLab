/**
 * Large drawings stay quick enough to work with. Earlier they did not:
 * - the timetable planner took 20 to 30 s per day type on the Damascus trams, six runs for one Tables recalculation
 *   (Damascus bug 21);
 * - on the Syria national drawing each click that added a track point ran two full builds of about 10 s each
 *   (Syria B014);
 * - Tables → Recalculate took about 13 minutes on the same drawing (B067).
 *
 * The check times, on the Damascus example and the Syria N1 railway (test/fixtures/syria-n1), with their design
 * rules, calendar and own vehicles: the railway editor's build, its build again after a track point moved, and
 * what Tables runs (building the railway, planning every day type, the cost estimate). Machines differ, so every
 * time is measured in units of a fixed piece of JavaScript work timed on the same machine just before, and the
 * limits are several times what they are today: they catch a step that becomes many times slower, not noise.
 * Times are the CPU time of the test's own thread, not the clock: on CI the API's tests run beside these, and
 * a step that waited for the CPU for minutes read as 3 times slower than it was (PR 962, 24 Dec).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import * as railDesign from "../src/wasm/rail-design/rail_design_wasm.js";
import { BASE_PRICES } from "../src/features/costs/economy";
import { estimate } from "../src/features/costs/model";
import { fleetFrom } from "../src/features/fleet/model";
import { setOwnVehicles } from "../src/features/fleet/registry";
import { readZip } from "../src/features/gtfs/zip";
import { setProjectServiceDay } from "../src/features/journey-planner/network";
import { loadRailEngine } from "../src/features/railways/engine";
import { railValues, setProjectRailRules } from "../src/features/railways/projectRules";
import type { Network } from "../src/features/railways/types";
import type { SavedStreetLine } from "../src/features/street-lines/saved";
import { buildRailway } from "../src/features/tables/railBuild";
import { publishDays, publishOptionsFrom } from "../src/features/timetables/railPublish";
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
const flat = async (points: [number, number][]) => points.map(() => 0);

interface Project {
  railway: Network;
  prefs: PreferencesDoc | null;
  fleet: unknown;
  streetLines: SavedStreetLine[];
}

const PROJECTS: Record<string, () => Promise<Project>> = {
  "Damascus example": async () => {
    const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), (n) => n.startsWith("data/"));
    const doc = (name: string) => (JSON.parse(files[`data/${name}.json`]!) as { doc: unknown }).doc;
    return {
      railway: doc("railway") as Network,
      prefs: doc("preferences") as PreferencesDoc,
      fleet: null,
      streetLines: (doc("street-lines") as { lines: SavedStreetLine[] }).lines,
    };
  },
  "Syria N1": async () => ({
    railway: json(`${N1}/railway.json`) as Network,
    prefs: json(`${N1}/preferences.json`) as PreferencesDoc,
    fleet: json(`${N1}/fleet.json`),
    streetLines: [],
  }),
};

/**
 * The longest each step may take, in units of the reference work (one unit is about 0.2 s on a developer machine).
 * Today there: Damascus builds in about 2.5 units, again after an edit in 0.9, and Tables takes about 345; N1
 * builds in about 2.6, again in 1.6, and Tables takes about 1,000 to 1,150. On CI, with the API's tests running
 * beside these, Tables measures about 1.3 times that (N1: 1,330 to 1,420). The limits are about 5 times today for a
 * build and below the bugs they guard against for Tables: B014 was about 50 units a build, bug 21 about 750 for
 * Tables and B067 about 3,900.
 *
 * Tables grew after this check was added on 23 Dec. N1 nearly doubled (from about 490) with PR 881: to keep a
 * line's trips steady after small edits, the timetable planner's repair step places the day up to 16 times
 * instead of 3. That cost is by design, so the N1 limit was raised to it. Damascus grew from about 190 with PR 815,
 * which keeps depot runs off the track the lines' trains run the other way; its limit stays, as it still passes.
 */
const LIMITS: Record<string, { build: number; rebuild: number; tables: number }> = {
  "Damascus example": { build: 12, rebuild: 12, tables: 520 },
  "Syria N1": { build: 15, rebuild: 15, tables: 3000 },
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
 * Purpose: the CPU time this thread has used, ms. Other processes and test files running at the same time do not
 * add to it, as they add to the clock. Where Node cannot give it, the clock.
 */
/** What `now` measures, for the failure message. */
const MEASURED = typeof process.threadCpuUsage === "function" ? "thread CPU time" : "the clock";

function now(): number {
  if (typeof process.threadCpuUsage !== "function") return performance.now();
  const u = process.threadCpuUsage();
  return (u.user + u.system) / 1000;
}

/** Purpose: ms for a fixed piece of JavaScript work (sorting numbers), the best of three: the machine's unit. */
function unit(): number {
  const once = () => {
    const t = now();
    let x = 0;
    for (let k = 0; k < 3; k++) {
      const a = Array.from({ length: 200_000 }, (_, i) => Math.sin(i * 7.1) * 1e6);
      a.sort((p, q) => p - q);
      x += a[1000]!;
    }
    if (!Number.isFinite(x)) throw new Error("unreachable");
    return now() - t;
  };
  return Math.min(once(), once(), once());
}

/** Purpose: set the project's rules, calendar and own vehicles as the page does when it opens. */
function open(p: Project) {
  setOwnVehicles(p.fleet ? fleetFrom(p.fleet).vehicles : []);
  setProjectRailRules({
    values: railValues(designValuesFrom(p.prefs), designTextsFrom(p.prefs), delaysFrom(p.prefs)),
    switchChoice: switchChoiceFrom(p.prefs),
  });
  setProjectServiceDay(serviceDayFor(calendarFrom(p.prefs), "weekday"));
}

/** Purpose: the drawing with one corner point of its longest track moved 5 m, as a click in the editor does. */
function onePointMoved(doc: Network): Network {
  const out = structuredClone(doc);
  const t = [...out.tracks].sort((a, b) => b.points.length - a.points.length)[0]!;
  const p = t.points[Math.floor(t.points.length / 2)]!;
  p.x += 5;
  return out;
}

/** Purpose: run `f` and the CPU time this thread spent on it, ms (`now`). */
async function timed<T>(f: () => Promise<T> | T): Promise<[T, number]> {
  const t = now();
  const out = await f();
  return [out, now() - t];
}

describe("large drawings stay quick", () => {
  it.each(Object.keys(PROJECTS))(
    "%s",
    async (name) => {
      // Work sent to a worker would not count in this thread's CPU time: the steps must run on it, as they do here.
      expect(typeof Worker).toBe("undefined");
      const p = await PROJECTS[name]!();
      open(p);
      const u = unit();
      const limit = LIMITS[name]!;
      const took: Record<string, number> = {};

      // The railway editor: a build, and a build after a track point moved.
      const engine = await loadRailEngine();
      try {
        const [view, build] = await timed(() => engine.build(p.railway, null));
        expect(view.issues.filter((i) => i.severity === "error" && !i.accepted)).toEqual([]);
        took.build = build;
        took.rebuild = (await timed(() => engine.build(onePointMoved(p.railway), null)))[1];
      } finally {
        engine.dispose();
      }

      // Tables: building the railway, planning every day type, and the cost estimate.
      took.tables = (
        await timed(async () => {
          const built = await buildRailway(p.railway, loadRailEngine, flat);
          const e = await loadRailEngine();
          try {
            e.build(p.railway, null);
            publishDays(
              e,
              p.railway,
              calendarFrom(p.prefs),
              publishOptionsFrom(p.prefs?.values),
              p.prefs?.values,
            );
          } finally {
            e.dispose();
          }
          estimate({
            railway: p.railway,
            view: built.view,
            reports: built.reports,
            streetLines: p.streetLines,
            prefs: p.prefs?.values,
            prices: BASE_PRICES,
          });
        })
      )[1];

      const units = Object.fromEntries(
        Object.entries(took).map(([k, v]) => [k, Math.round((v / u) * 10) / 10]),
      );
      const slow = (Object.keys(limit) as (keyof typeof limit)[])
        .filter((k) => units[k]! > limit[k])
        .map((k) => `${k}: ${units[k]} units (${Math.round(took[k]!)} ms), limit ${limit[k]}`);
      expect(
        slow,
        `one unit is ${u.toFixed(0)} ms of ${MEASURED}; all steps: ${JSON.stringify(units)}`,
      ).toEqual([]);
    },
    1_800_000,
  );

  it("the unit is steady enough to measure in", () => {
    const a = unit();
    const b = unit();
    expect(a).toBeGreaterThan(5);
    expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(3);
  });
});
