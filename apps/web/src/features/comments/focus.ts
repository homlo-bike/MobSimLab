import { useCallback, useSyncExternalStore } from "react";
import type { CommentObjectType } from "./api";

/** A request to show one object on the map in its edit tool, as a comment chosen in the console asks. */
export interface CommentFocus {
  type: CommentObjectType;
  id: string;
  /** Grows with each request, so the same object can be asked for twice. */
  n: number;
}

let current: CommentFocus | null = null;
let count = 0;
const listeners = new Set<() => void>();

/**
 * Purpose: ask the edit tool of an object to select it and bring the map onto it (a comment was chosen in the
 * console's Comments tab). The tool takes the request up once it is open and has the object, then calls
 * `doneCommentFocus`. Side effects: replaces any earlier request; tells the tools listening.
 */
export function focusCommentObject(type: CommentObjectType, id: string | number): void {
  current = { type, id: String(id), n: ++count };
  for (const f of listeners) f();
}

/** Purpose: forget a request once its tool has shown the object (a newer request stays). */
export function doneCommentFocus(n: number): void {
  if (current?.n !== n) return;
  current = null;
  for (const f of listeners) f();
}

/** Purpose: the waiting request, for tests. */
export function pendingCommentFocus(): CommentFocus | null {
  return current;
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/**
 * Purpose: the waiting request for one of the given object types, for an edit tool to take up; null when there is
 * none for it. Re-renders the caller when a request comes or goes.
 */
export function useCommentFocus(types: readonly CommentObjectType[]): {
  focus: CommentFocus | null;
  done: (n: number) => void;
} {
  const all = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  const done = useCallback((n: number) => doneCommentFocus(n), []);
  return { focus: all && types.includes(all.type) ? all : null, done };
}
