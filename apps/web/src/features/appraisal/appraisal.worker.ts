/// <reference lib="webworker" />
/**
 * The appraisal's engine (away.ts): its own worker on the server (shell/serverWorker.ts), so the second or more a
 * large network's Monte Carlo draws take does not hold up the other engines' calls. One call, `appraise`, with the
 * input and draws as `wire.ts` text, answered with the appraisal as `wire.ts` text.
 */
import { answerCalls } from "../../shell/awayCalls";
import { appraiseCall } from "./wire";

answerCalls(self as unknown as Parameters<typeof answerCalls>[0], (method, args) => {
  if (method !== "appraise") throw new Error(`unknown appraisal call ${method}`);
  return appraiseCall(String(args[0]));
});
