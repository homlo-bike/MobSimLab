/**
 * The project's drawn railway as the Simulator tab's capacity run loads it, for the API (MCP `start_run` with
 * network kind "project"). Built by `vite build --ssr` into apps/api/wasm/drawn-network (see vite.server.config.ts),
 * so the API runs the same code as the Simulator tab instead of a copy of it.
 *
 * It runs in a worker thread of the API, one project at a time: the rail engine's own vehicles and design rules
 * are set for the whole module (fleet/registry.ts, railways/projectRules.ts), as the Workspace sets them for the
 * open project.
 */
import { initSync } from "../wasm/rail-design/rail_design_wasm.js";
import { buildDrawnNetwork, type DrawnProblem } from "../features/capacity/drawn";
import { projectRunSettings } from "../features/capacity/projectSettings";
import { loadRailEngine } from "../features/railways/engine";
import { railValues, setProjectRailRules } from "../features/railways/projectRules";
import type { LonLat, Network } from "../features/railways/types";
import { setOwnVehicles } from "../features/fleet/registry";
import { fleetFrom } from "../features/fleet/model";
import {
  delaysFrom,
  designTextsFrom,
  designValuesFrom,
  type PreferencesDoc,
  switchChoiceFrom,
} from "../workspace/preferences";

let ready = false;

/**
 * Purpose: instantiate the rail engine's WebAssembly module (once per thread).
 * Inputs: the bytes of rail_design_wasm_bg.wasm, which the build copies next to this bundle.
 */
export function initEngine(wasm: Uint8Array): void {
  if (ready) return;
  initSync({ module: wasm });
  ready = true;
}

/** What the capacity run needs from the drawing, or why it cannot be tested. */
export type ProjectNetwork =
  | {
      /** Track topology export (JSON text, contracts/rail-topology.schema.json). */
      topology: string;
      /** The service lines (JSON text `{"service_lines": [...]}`). */
      lines: string;
      /** The lines the timetable planner cannot run, each with why. */
      cannotRun: string[];
      /** The run settings the project sets (Project preferences → All parameters), as the Simulator tab uses. */
      settings: Record<string, unknown>;
      /** What the build left out, such as level crossings where some streets did not load. */
      notes: string[];
    }
  | { problem: DrawnProblem };

/**
 * Purpose: build the project's drawn railway with its terrain heights, its design rules and its own vehicles, and
 * give the capacity run its topology and service lines, as the Simulator tab does.
 * Inputs: the project's railway, preferences and fleet documents (as saved); `heights` gives ground heights at
 * points, m (null without data), from the project's terrain source; `streetTile` the OSM XML of a street tile at
 * zoom 14, so the topology has the level crossings the railway tool finds (none without it).
 * Output: the network, or the problem that keeps the drawing from a test. Throws when the heights did not load,
 * or when `initEngine` was not called first.
 */
export async function projectNetwork(
  railway: unknown,
  preferences: unknown,
  fleet: unknown,
  heights: (points: LonLat[]) => Promise<(number | null)[]>,
  streetTile?: (x: number, y: number) => Promise<string>,
): Promise<ProjectNetwork> {
  if (!ready) throw new Error("the rail engine was not loaded");
  const prefs = (preferences ?? null) as PreferencesDoc | null;
  setOwnVehicles(fleet ? fleetFrom(fleet).vehicles : []);
  setProjectRailRules({
    values: railValues(designValuesFrom(prefs), designTextsFrom(prefs), delaysFrom(prefs)),
    switchChoice: switchChoiceFrom(prefs),
  });
  try {
    const values = prefs?.values ?? undefined;
    const notes: string[] = [];
    const built = await buildDrawnNetwork(
      (railway ?? null) as Network | null,
      loadRailEngine,
      heights,
      values,
      undefined,
      streetTile && {
        fetch: streetTile,
        failed: (why) =>
          notes.push(`the run has no level crossings where some streets did not load (${why})`),
      },
    );
    if (typeof built === "string") return { problem: built };
    return {
      topology: built.topology,
      lines: built.lines,
      cannotRun: built.cannotRun,
      settings: projectRunSettings(values),
      notes,
    };
  } finally {
    setOwnVehicles([]);
    setProjectRailRules(null);
  }
}
