/// <reference lib="webworker" />
/**
 * The calculations that took one call of an engine on the page (energy, depot layout, GTFS, cargo bike, the mode
 * kits, the appraisal), in one worker the server runs (shell/serverWorker.ts): each message is one call `"<engine>.<function>"`
 * with JSON texts, answered with the engine's JSON text (see `answerCalls`). Each engine's WebAssembly module is
 * loaded the first time it is called.
 */
import { answerCalls } from "../shell/awayCalls";

type Module<T> = Promise<T> | null;
let energy: Module<typeof import("../wasm/energy/energy_wasm.js")> = null;
let depot: Module<typeof import("../wasm/depot-layout/depot_layout_wasm.js")> = null;
let gtfs: Module<typeof import("../wasm/gtfs/gtfs_wasm.js")> = null;
let cargo: Module<typeof import("../wasm/cargo-bike/cargo_bike_wasm.js")> = null;
let kits: Module<typeof import("../wasm/mode-kits/mode_kits_wasm.js")> = null;
let appraisal: Module<typeof import("../features/appraisal/wire")> = null;

/** Purpose: a WebAssembly module, loaded and started once. */
function started<T extends { default: () => Promise<unknown> }>(load: () => Promise<T>): Promise<T> {
  return load().then(async (m) => {
    await m.default();
    return m;
  });
}

const str = (v: unknown) => String(v);

/** Purpose: run one call. Inputs: `"<engine>.<function>"` and its arguments. Output: the engine's answer. */
async function run(method: string, a: unknown[]): Promise<unknown> {
  switch (method) {
    case "energy.estimate": {
      const m = await (energy ??= started(() => import("../wasm/energy/energy_wasm.js")));
      return m.estimate_energy(str(a[0]));
    }
    case "depot.generate":
    case "depot.analyse":
    case "depot.size":
    case "depot.envelope":
    case "depot.assign_fleet": {
      const m = await (depot ??= started(() => import("../wasm/depot-layout/depot_layout_wasm.js")));
      if (method === "depot.generate") return m.generate_layout(str(a[0]));
      if (method === "depot.analyse") return m.analyse_depot(str(a[0]));
      if (method === "depot.size") return m.size_depot(str(a[0]));
      if (method === "depot.assign_fleet") return m.assign_fleet(str(a[0]));
      return m.lane_envelope(str(a[0]), str(a[1]));
    }
    case "gtfs.import":
    case "gtfs.export": {
      const m = await (gtfs ??= started(() => import("../wasm/gtfs/gtfs_wasm.js")));
      return method === "gtfs.import" ? m.import_gtfs(str(a[0])) : m.export_gtfs(str(a[0]));
    }
    case "cargo.defaults":
    case "cargo.kits":
    case "cargo.trip":
    case "cargo.rangeMap":
    case "cargo.savings":
    case "cargo.route": {
      const m = await (cargo ??= started(() => import("../wasm/cargo-bike/cargo_bike_wasm.js")));
      if (method === "cargo.defaults") return m.defaults();
      if (method === "cargo.kits") return m.kits();
      if (method === "cargo.trip") return m.trip(str(a[0]));
      if (method === "cargo.rangeMap") return m.range_map(str(a[0]));
      if (method === "cargo.savings") return m.savings(str(a[0]));
      // A route over the streets of the tiles: built here, as the page built it, and freed after.
      const router = new m.CargoBikeRouter();
      try {
        for (const xml of a[0] as string[]) router.add_osm(xml);
        router.set_street_setups(str(a[1]));
        const built = router.build();
        return JSON.stringify({ built, route: built === 0 ? null : JSON.parse(router.route(str(a[2]))) });
      } finally {
        router.free();
      }
    }
    case "kits.buildSpanLine":
    case "kits.buildWaterLine":
    case "kits.estimateZone":
    case "kits.simulateZone": {
      const m = await (kits ??= started(() => import("../wasm/mode-kits/mode_kits_wasm.js")));
      if (method === "kits.buildSpanLine") return m.build_span_line(str(a[0]));
      if (method === "kits.buildWaterLine") return m.build_water_line(str(a[0]));
      if (method === "kits.estimateZone") return m.estimate_zone(str(a[0]));
      return m.simulate_zone(str(a[0]));
    }
    case "appraisal.appraise": {
      // Plain TypeScript, no WebAssembly: loaded on the first appraisal.
      const m = await (appraisal ??= import("../features/appraisal/wire"));
      return m.appraiseCall(str(a[0]));
    }
  }
  throw new Error(`unknown engine call ${method}`);
}

answerCalls(self as unknown as Parameters<typeof answerCalls>[0], run);
