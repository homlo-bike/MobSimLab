/**
 * The error a calculation's work ends with when the calculation was cancelled (`cancelCalculations` in
 * calcProgress.ts): the rail engine closed, its planners stopped or its build not started. Work that ends with
 * it stays quiet, as the planner asked for it; any other error is a failure to report.
 */
export class CalculationCancelled extends Error {
  override name = "CalculationCancelled";
}

/** Purpose: whether work ended because its calculation was cancelled, not because it failed. */
export function isCancelled(e: unknown): boolean {
  return e instanceof CalculationCancelled;
}
