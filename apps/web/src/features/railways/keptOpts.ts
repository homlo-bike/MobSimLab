import { type Dispatch, type SetStateAction, useCallback, useState } from "react";

/**
 * Purpose: the settings for the next track, station or switch, remembered in this browser per project, so a
 * reload does not silently put them back (tracks drawn after a reload came out electrified although "None"
 * was chosen before). Without a `key` (tests, a drawing outside a project) they live for the session only.
 * Stored fields of another type than the default's, or unknown ones, are dropped.
 */
export function useKeptOpts<T extends object>(
  key: string | undefined,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [opts, setOpts] = useState<T>(() => readOpts(key, initial));
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (action) =>
      setOpts((before) => {
        const next = typeof action === "function" ? action(before) : action;
        if (key) {
          try {
            localStorage.setItem(key, JSON.stringify(next));
          } catch {
            // Storage blocked: the settings are simply not remembered.
          }
        }
        return next;
      }),
    [key],
  );
  return [opts, set];
}

/** Purpose: `initial` with the stored fields of the same type laid over it. */
export function readOpts<T extends object>(key: string | undefined, initial: T): T {
  if (!key) return initial;
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
    if (!stored || typeof stored !== "object") return initial;
    const out = { ...initial } as Record<string, unknown>;
    for (const [k, v] of Object.entries(initial)) {
      const s = (stored as Record<string, unknown>)[k];
      // `null` is a value of its own (a switch element left to the mode's default).
      if (s !== undefined && (typeof s === typeof v || v === null || s === null)) out[k] = s;
    }
    return out as T;
  } catch {
    return initial;
  }
}
