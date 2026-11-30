/// <reference lib="webworker" />
/**
 * The journey planner in a Web Worker (see `loadWasmPlanner` in engine.ts): compiling the timetable of a
 * city-wide network and a day's profile of journeys take a moment, and the page stays responsive meanwhile.
 * One worker holds one compiled timetable, made by the first call (`compile`); the page ends the worker to
 * dispose of it. Arguments and answers are the engine's JSON texts; the benefit tables' reach questions
 * (`stopIds`, `reachMany`) are answered with lists of numbers.
 */
import init, { JourneyPlanner } from "../../wasm/journey-planner/journey_planner_wasm.js";
import { answerCalls } from "../../shell/awayCalls";

let planner: JourneyPlanner | null = null;

answerCalls(self, async (method, args) => {
  if (method === "compile") {
    await init();
    planner?.free();
    planner = new JourneyPlanner(args[0] as string, args[1] as string);
    return "";
  }
  if (!planner) throw new Error("the timetable is not compiled");
  switch (method) {
    case "summary":
      return planner.summary();
    case "plan":
      return planner.plan(args[0] as string);
    case "profile":
      return planner.profile(args[0] as string);
    case "planWithWalks":
      return planner.plan_with_walks(args[0] as string, args[1] as string);
    case "profileWithWalks":
      return planner.profile_with_walks(args[0] as string, args[1] as string);
    case "stopIds":
      return planner.stop_ids();
    case "reachMany": {
      const [lon, lat, t0s] = args as [number, number, number[]];
      return t0s.map((t0) => planner!.reach_times(lon, lat, Math.round(t0)));
    }
    default:
      throw new Error(`unknown call ${method}`);
  }
});
