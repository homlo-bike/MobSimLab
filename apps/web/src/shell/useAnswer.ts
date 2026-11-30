import { type DependencyList, useEffect, useMemo, useState } from "react";

/**
 * Purpose: the answer to a question asked of an engine that may run in the page (answers at once) or in a Web
 * Worker (answers with a promise). An answer given at once is returned in the same render, as `useMemo` would.
 * While a promise is under way the last answer stays (or `pending` before the first), so the screen does not
 * flicker between two questions; an answer to a question asked before the latest one is dropped.
 * Inputs: `ask` (must not throw or reject: it answers its own errors), what to show before the first answer,
 * and the values the question depends on.
 */
export function useAnswer<T>(ask: () => T | Promise<T>, pending: T, deps: DependencyList): T {
  // The caller names what the question depends on, as with `useMemo` itself.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(ask, deps);
  const [late, setLate] = useState<{ value: T } | null>(null);
  useEffect(() => {
    if (!(now instanceof Promise)) {
      // An answer given at once ends what was kept from a worker: it is not shown again later.
      setLate(null);
      return;
    }
    let live = true;
    void now.then((value) => {
      if (live) setLate({ value });
    });
    return () => {
      live = false;
    };
  }, [now]);
  if (!(now instanceof Promise)) return now;
  return late ? late.value : pending;
}
