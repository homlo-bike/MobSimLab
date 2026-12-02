import { type DependencyList, useEffect, useMemo, useState } from "react";

/**
 * Purpose: the result of an engine call as a value of the page. Calculations run on the server, so an engine's
 * answer comes later: the value is the last answer until the new one arrives (null before the first). An engine
 * that answers at once (tests pass their own) gives its value at once.
 * Inputs: what works the value out (null: no value), its inputs, and what to do with a failure.
 * Output: the value, or null.
 */
export function useEngineValue<T>(
  run: () => T | Promise<T> | null,
  deps: DependencyList,
  onError: (e: unknown) => void,
): T | null {
  const out = useMemo((): { value: T | Promise<T> | null } | { error: unknown } => {
    try {
      return { value: run() };
    } catch (error) {
      return { error };
    }
    // The caller names the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names the inputs
  }, deps);
  const [answer, setAnswer] = useState<{ of: Promise<T>; value: T } | null>(null);
  useEffect(() => {
    if ("error" in out) {
      onError(out.error);
      return;
    }
    const v = out.value;
    if (!(v instanceof Promise)) return;
    let live = true;
    v.then(
      (value) => live && setAnswer({ of: v, value }),
      (e: unknown) => live && onError(e),
    );
    return () => {
      live = false;
    };
    // Once per new calculation.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per new calculation
  }, [out]);
  if ("error" in out) return null;
  if (out.value instanceof Promise) return answer?.value ?? null;
  return out.value;
}
