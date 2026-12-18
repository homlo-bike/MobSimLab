/**
 * The page's engines as the API runs them (shell/serverWorker.ts, apps/api/src/compute): the same Web Worker
 * modules, bundled for Node into apps/api/wasm/compute by `vite build -c vite.compute.config.ts`. The API starts
 * one thread per engine the page opens; the thread sets up `self` as a Web Worker has it and loads one module
 * from here, which then answers the page's messages as it does in the browser.
 */
import type { ComputeWorkerName } from "../shell/serverWorker";

export { decodeMessage, encodeMessage } from "../shell/computeWire";

/** The engines, by the name the page asks for. Each module sets `self.onmessage` when it loads. */
export const COMPUTE_WORKERS: Record<ComputeWorkerName, () => Promise<unknown>> = {
  capacity: () => import("../features/capacity/capacity.worker"),
  noise: () => import("../features/noise/noise.worker"),
  "rail-build": () => import("../features/railways/railBuild.worker"),
  "rail-publish": () => import("../features/railways/railPublish.worker"),
  walk: () => import("../features/street-lines/walk.worker"),
  lanes: () => import("../features/street-setup/lanes.worker"),
  "journey-planner": () => import("../features/journey-planner/journeyPlanner.worker"),
  engines: () => import("./engines.worker"),
  replay: () => import("../features/capacity/replay.worker"),
  appraisal: () => import("../features/appraisal/appraisal.worker"),
  schematic: () => import("../features/schematic/layout.worker"),
};

/** Purpose: load one engine into this thread. Inputs: its name. Throws for a name that is not an engine. */
export async function loadWorker(name: string): Promise<void> {
  const load = (COMPUTE_WORKERS as Record<string, (() => Promise<unknown>) | undefined>)[name];
  if (!Object.hasOwn(COMPUTE_WORKERS, name) || !load) throw new Error(`no engine ${name}`);
  await load();
}
