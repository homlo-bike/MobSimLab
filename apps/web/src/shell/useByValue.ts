import { useMemo } from "react";

/**
 * Purpose: a value worked out from `source` that stays the very same object while its content is the same, so
 * what depends on it does not run again when another part of `source` changed. The value is worked out and
 * compared only when `source` itself changes, not on every render. Inputs: how to work the value out (it must
 * survive JSON: plain objects, arrays, numbers, strings) and the thing it is worked out from.
 */
export function useByValue<S, T>(make: (source: S) => T, source: S): T {
  // `make` is left out on purpose: callers pass a new function each render, and it only reads `source`.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const json = useMemo(() => JSON.stringify(make(source)), [source]);
  return useMemo(() => JSON.parse(json) as T, [json]);
}
