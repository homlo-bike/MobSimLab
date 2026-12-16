/**
 * Three-way merge of a saved part's JSON document, for accepting an agent's proposal that started from an older
 * version of the part than the one saved now (Syria bug log, 15 Dec: accepting a stale proposal replaced newer
 * saves). Only what the agent changed from the version it started from is put onto the saved part; what was saved
 * since stays. When the agent and the later saves changed the same thing differently, nothing is merged and the
 * places are named.
 */

/** Most conflicting places named. */
const MAX_CONFLICTS = 20;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Purpose: whether two JSON values are the same, whatever the order of their objects' keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]));
  }
  return false;
}

type Id = string | number;
const idOf = (v: unknown): Id | undefined => {
  if (!isObj(v)) return undefined;
  return typeof v.id === "string" || typeof v.id === "number" ? v.id : undefined;
};
/** An array whose items are all objects with a unique string or number `id` (an empty one too). */
const idArray = (v: unknown): v is Record<string, unknown>[] =>
  Array.isArray(v) && v.every((x) => idOf(x) !== undefined) && new Set(v.map(idOf)).size === v.length;

const label = (x: Record<string, unknown>) =>
  `id ${String(x.id)}${typeof x.name === "string" && x.name ? ` (${x.name.slice(0, 40)})` : ""}`;

/**
 * Purpose: merge the changes from `base` to `mine` onto `theirs`. Objects are merged key by key; arrays of objects
 * with ids (tracks, stations, lines…) item by item, by id, so an object added, changed or removed on one side
 * keeps the other side's changes to other objects; any other value or array is taken whole from the side that
 * changed it.
 * Inputs: the document the agent started from (undefined: the part was never saved), the agent's document, and
 * the document saved now.
 * Output: the merged document, or the places both sides changed differently (readable paths such as
 * `stations › id 46 (Nasib) › x`; at most MAX_CONFLICTS, `more` counting the rest).
 */
export function mergeJson(
  base: unknown,
  mine: unknown,
  theirs: unknown,
): { doc: unknown } | { conflicts: string[]; more: number } {
  const conflicts: string[] = [];
  let more = 0;
  const clash = (path: string[]) => {
    if (conflicts.length < MAX_CONFLICTS) conflicts.push(path.join(" › ") || "(whole document)");
    else more++;
  };

  const merge = (b: unknown, m: unknown, t: unknown, path: string[]): unknown => {
    if (sameJson(m, b)) return t;
    if (sameJson(t, b)) return m;
    if (sameJson(m, t)) return m;
    if (isObj(m) && isObj(t) && (b === undefined || isObj(b))) {
      const bo = (b ?? {}) as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
        const v = merge(bo[k], m[k], t[k], [...path, k]);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    if (idArray(m) && idArray(t) && (b === undefined || idArray(b))) {
      const bm = new Map((b ?? []).map((x) => [idOf(x)!, x]));
      const mm = new Map(m.map((x) => [idOf(x)!, x]));
      const out: unknown[] = [];
      for (const ti of t) {
        const id = idOf(ti)!;
        const bi = bm.get(id);
        const mi = mm.get(id);
        if (mi === undefined) {
          // Saved since and not in the agent's: added since, or removed by the agent.
          if (bi === undefined) out.push(ti);
          else if (!sameJson(ti, bi)) {
            clash([...path, label(ti)]);
            out.push(ti);
          }
        } else if (bi === undefined && !sameJson(mi, ti)) {
          // Added on both sides under the same id, as two different objects.
          clash([...path, label(mi)]);
          out.push(ti);
        } else out.push(merge(bi, mi, ti, [...path, label(ti)]));
      }
      const tm = new Set(t.map(idOf));
      for (const mi of m) {
        const id = idOf(mi)!;
        if (tm.has(id)) continue;
        const bi = bm.get(id);
        // Added by the agent; or removed since, which stands unless the agent changed the object.
        if (bi === undefined) out.push(mi);
        else if (!sameJson(mi, bi)) clash([...path, label(mi)]);
      }
      return out;
    }
    clash(path);
    return t;
  };

  const doc = merge(base, mine, theirs, []);
  return conflicts.length ? { conflicts, more } : { doc };
}
