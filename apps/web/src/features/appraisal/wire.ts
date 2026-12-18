/**
 * The appraisal as it travels to the engine that works it out away from the page (away.ts) and back: JSON text
 * that keeps the numbers JSON has no words for. Kept apart from the page's hook so the engine loads no React.
 */
import { type AppraisalInput, appraise } from "./model";

/**
 * Purpose: a value as JSON text, with the numbers JSON has no words for (a ratio of NaN where a line has no
 * costs, an infinite value) kept, so the appraisal reads the same after the trip.
 */
export function toWire(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "number" && !Number.isFinite(x) ? { $num: String(x) } : x,
  );
}

/** Purpose: a value from `toWire`'s text. */
export function fromWire<T>(text: string): T {
  return JSON.parse(text, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x) && typeof (x as { $num?: unknown }).$num === "string"
      ? Number((x as { $num: string }).$num)
      : x,
  ) as T;
}

/** Purpose: the engine's side of `appraisal.appraise`: the input and draws as `toWire` text, the answer too. */
export function appraiseCall(text: string): string {
  const { input, draws } = fromWire<{ input: AppraisalInput; draws?: number }>(text);
  return toWire(appraise(input, draws));
}
