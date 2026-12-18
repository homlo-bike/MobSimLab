/// <reference lib="webworker" />
/**
 * The schematic layout's engine (away.ts): a network of thousands of stations takes seconds to lay out, which froze
 * the page each time a station was dragged. One call, `layout`, with the `LayoutAsk` as JSON text, answered with
 * the `LayoutResult` as JSON text.
 */
import { answerCalls } from "../../shell/awayCalls";
import { type LayoutAsk, layoutOf } from "./layout";

answerCalls(self as unknown as Parameters<typeof answerCalls>[0], (method, args) => {
  if (method !== "layout") throw new Error(`unknown schematic call ${method}`);
  return JSON.stringify(layoutOf(JSON.parse(String(args[0])) as LayoutAsk));
});
