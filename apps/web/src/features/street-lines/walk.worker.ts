/// <reference lib="webworker" />
/**
 * The walk analysis in a Web Worker (see `loadWalkEngine` in engine.ts): building the walk network of a city
 * and working out its coverage takes seconds, and the page stays responsive meanwhile. One worker holds one
 * analysis; the page ends the worker to dispose of it. Arguments and answers are the engine's JSON texts.
 */
import init, { WalkAnalysis } from "../../wasm/street-routing/street_routing_wasm.js";
import { answerCalls } from "../../shell/awayCalls";

let analysis: Promise<WalkAnalysis> | null = null;

answerCalls(self, async (method, args) => {
  analysis ??= init().then(() => new WalkAnalysis());
  const w = await analysis;
  switch (method) {
    case "set_profile":
      return w.set_profile(args[0] as string);
    case "add_osm":
      return w.add_osm(args[0] as string);
    case "set_junctions":
      return w.set_junctions(args[0] as string);
    case "build":
      return w.build();
    case "ready":
      return w.ready();
    case "height_cells":
      return w.height_cells(args[0] as number);
    case "set_heights":
      return w.set_heights(args[0] as number, args[1] as string);
    case "coverage":
      return w.coverage(args[0] as string);
    case "catchment":
      return w.catchment(args[0] as string, args[1] as number, args[2] as string);
    case "walk_paths":
      return w.walk_paths(
        args[0] as number,
        args[1] as number,
        args[2] as string,
        args[3] as boolean,
        args[4] as number,
        args[5] as string,
      );
    case "spacing":
      return w.spacing(args[0] as string);
    default:
      throw new Error(`unknown call ${method}`);
  }
});
