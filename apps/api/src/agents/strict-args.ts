import { z } from "zod";

/**
 * Tool arguments with no unknown names. Zod objects drop keys they do not know, so an argument an agent misnames
 * (construction for existing_track, a field one tool has and another lacks) was dropped without a word and the
 * call answered as if it had been done (SYR-B5, 29 Dec 2026). Every tool's arguments, and the objects inside
 * them, now refuse a name they do not have, and the answer lists the names they do have.
 */

// Zod's own shapes, read only to rebuild a schema with strict objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Def = any;
type Schema = z.ZodType;

/** Purpose: the message of an unknown name: which ones, and the names the object has. */
function unknownText(keys: readonly string[], known: readonly string[], top: string | null): string {
  const list = keys.map((k) => `"${k}"`).join(", ");
  const s = keys.length > 1 ? "s" : "";
  return top
    ? `${top} has no argument${s} ${list}, so nothing was done; its arguments are ${known.join(", ")}`
    : `unknown field${s} ${list}, so nothing was done; the fields here are ${known.join(", ")}`;
}

/**
 * Purpose: a copy of `s` in which every object refuses unknown keys, with its description and other metadata.
 * Input: `top`, the tool's name, for the message of the arguments object itself.
 * Output: `s` itself when nothing in it changes. An object that already says what to do with other keys (loose
 * or with its own catchall) is kept so (a strict one gets the message too); intersections and lazy schemas are kept as they are, as their objects
 * see only part of the keys.
 */
export function strictSchema(s: Schema, top: string | null = null, seen = new Map<Schema, Schema>()): Schema {
  const done = seen.get(s);
  if (done && !top) return done;
  const def: Def = (s as unknown as { _zod: { def: Def } })._zod.def;
  const sub = (x: Schema): Schema => strictSchema(x, null, seen);
  let out: Schema = s;
  switch (def.type) {
    case "object": {
      const shape = def.shape as Record<string, Schema>;
      const next = Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, sub(v)]));
      const known = Object.keys(shape);
      const changed = known.some((k) => next[k] !== shape[k]);
      // Objects that were strict already get the same message, which names the fields they do have.
      const strictBefore = def.catchall?._zod?.def?.type === "never";
      if (def.catchall === undefined || strictBefore) {
        const own = def.error as ((i: unknown) => unknown) | undefined;
        out = s.clone({
          ...def,
          shape: next,
          catchall: strictBefore ? def.catchall : z.never(),
          error: (iss: { code?: string; keys?: string[] }) =>
            iss.code === "unrecognized_keys" ? unknownText(iss.keys ?? [], known, top) : own?.(iss),
        });
      } else if (changed) out = s.clone({ ...def, shape: next });
      break;
    }
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "nonoptional":
    case "readonly":
    case "catch": {
      const inner = sub(def.innerType);
      if (inner !== def.innerType) out = s.clone({ ...def, innerType: inner });
      break;
    }
    case "array": {
      const el = sub(def.element);
      if (el !== def.element) out = s.clone({ ...def, element: el });
      break;
    }
    case "union": {
      const options = (def.options as Schema[]).map(sub);
      if (options.some((o, i) => o !== def.options[i])) out = s.clone({ ...def, options });
      break;
    }
    case "tuple": {
      const items = (def.items as Schema[]).map(sub);
      const rest = def.rest ? sub(def.rest) : def.rest;
      if (rest !== def.rest || items.some((o, i) => o !== def.items[i]))
        out = s.clone({ ...def, items, rest });
      break;
    }
    case "record": {
      const valueType = sub(def.valueType);
      if (valueType !== def.valueType) out = s.clone({ ...def, valueType });
      break;
    }
    case "pipe": {
      const from = sub(def.in);
      if (from !== def.in) out = s.clone({ ...def, in: from });
      break;
    }
    default:
      break;
  }
  if (out !== s) {
    // A clone leaves the description (kept in the registry, not the definition) behind.
    const meta = z.globalRegistry.get(s);
    if (meta) z.globalRegistry.add(out, meta);
  }
  if (!top) seen.set(s, out);
  return out;
}

/** Purpose: a tool's inputSchema (a shape of arguments, or an object schema) with no unknown names allowed. */
export function strictToolInput(name: string, input: unknown): unknown {
  if (input === undefined || input === null || typeof input !== "object") return input;
  const schema = "_zod" in input ? (input as Schema) : z.object(input as Record<string, Schema>);
  return strictSchema(schema, name);
}
