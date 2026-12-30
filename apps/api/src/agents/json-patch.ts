import { z } from "zod";

/**
 * JSON Patch (RFC 6902) with JSON Pointers (RFC 6901), for agents that change one piece of a large saved document
 * (edit_project_data) instead of sending all of it back. The document is copied first; a patch that fails in the
 * middle changes nothing.
 */

/** Most operations in one patch. */
export const MAX_PATCH_OPS = 2000;
/**
 * Most bytes the operations of one patch may copy, replace and remove in all, as a multiple of the largest document.
 * Each is measured and copied on the API's thread: 1,000 pairs that copied and removed the same large list left the
 * document's size as it was and held up every page for a minute (code review 2026-12-30, M7).
 */
export const PATCH_WORK_FACTOR = 8;

const pointer = z.string().max(2000).describe('JSON Pointer, e.g. "/lines/0/name"; "" is the whole document');

export const patchOp = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("add"), path: pointer, value: z.unknown() }),
  z.strictObject({ op: z.literal("remove"), path: pointer }),
  z.strictObject({ op: z.literal("replace"), path: pointer, value: z.unknown() }),
  z.strictObject({ op: z.literal("move"), from: pointer, path: pointer }),
  z.strictObject({ op: z.literal("copy"), from: pointer, path: pointer }),
  z.strictObject({ op: z.literal("test"), path: pointer, value: z.unknown() }),
]);
export type PatchOp = z.infer<typeof patchOp>;

/** A patch that cannot be applied: the agent sees the message. */
export class PatchError extends Error {}

/** Keys that would reach an object's prototype; never followed or written. */
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

/** Purpose: the keys of a JSON Pointer ("/a/0/b~1c" → ["a", "0", "b/c"]). */
export function parsePointer(p: string): string[] {
  if (p === "") return [];
  if (!p.startsWith("/"))
    throw new PatchError(`"${p.slice(0, 80)}" is not a JSON Pointer; it starts with "/"`);
  return p
    .slice(1)
    .split("/")
    .map((k) => {
      const key = k.replace(/~1/g, "/").replace(/~0/g, "~");
      if (UNSAFE.has(key)) throw new PatchError(`the key "${key}" cannot be used`);
      return key;
    });
}

type Container = Record<string, unknown> | unknown[];

function isContainer(v: unknown): v is Container {
  return typeof v === "object" && v !== null;
}

/** Purpose: the position a key names in a list; "-" is the end when `end` is allowed. */
function index(list: unknown[], key: string, end: boolean, p: string): number {
  if (end && key === "-") return list.length;
  if (!/^(0|[1-9]\d*)$/.test(key)) throw new PatchError(`"${key}" in ${p} is not a list position`);
  const i = Number(key);
  if (i > list.length || (!end && i === list.length))
    throw new PatchError(`${p}: position ${i} is past the end of a list of ${list.length}`);
  return i;
}

/** Purpose: the value at a pointer, or a PatchError when there is none. */
function get(doc: unknown, p: string): unknown {
  let v = doc;
  for (const k of parsePointer(p)) {
    if (Array.isArray(v)) v = v[index(v, k, false, p)];
    else if (isContainer(v) && Object.hasOwn(v, k)) v = (v as Record<string, unknown>)[k];
    else throw new PatchError(`${p} is not in the document`);
  }
  return v;
}

/** Purpose: the container that holds the last key of a pointer, with that key. */
function parent(doc: unknown, p: string): [Container, string] {
  const keys = parsePointer(p);
  if (!keys.length) throw new PatchError("this operation needs a path inside the document");
  const last = keys.pop()!;
  const at = get(
    doc,
    keys.length ? "/" + keys.map((k) => k.replace(/~/g, "~0").replace(/\//g, "~1")).join("/") : "",
  );
  if (!isContainer(at)) throw new PatchError(`${p}: its parent is not an object or a list`);
  return [at, last];
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (isContainer(a) && isContainer(b) && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]));
  }
  return false;
}

function add(doc: unknown, p: string, value: unknown): unknown {
  if (p === "") return value;
  const [c, k] = parent(doc, p);
  if (Array.isArray(c)) c.splice(index(c, k, true, p), 0, value);
  else c[k] = value;
  return doc;
}

function remove(doc: unknown, p: string): unknown {
  const [c, k] = parent(doc, p);
  if (Array.isArray(c)) c.splice(index(c, k, false, p), 1);
  else if (Object.hasOwn(c, k)) delete c[k];
  else throw new PatchError(`${p} is not in the document`);
  return doc;
}

/** Purpose: the size of a value written as JSON, in bytes (0 for a value JSON leaves out). */
export function jsonBytes(v: unknown): number {
  const s = JSON.stringify(v);
  return s === undefined ? 0 : Buffer.byteLength(s);
}

/**
 * Purpose: apply a JSON Patch to a copy of `doc`.
 * Input: `maxBytes`, when given, the largest the document may grow to. Its size is followed after every
 * operation, so a patch that copies the document into itself over and over is stopped before it fills the
 * memory, not after (code review 2026-12-21, H1). The count leaves out key names and so may be a little low;
 * the caller still measures the finished document.
 * Output: the changed copy; `doc` is left as it was.
 * Errors: PatchError naming the operation (counted from 0) that could not be applied, or that made the
 * document larger than `maxBytes`, or the operations' work larger than PATCH_WORK_FACTOR times that.
 */
export function applyPatch(doc: unknown, ops: readonly PatchOp[], maxBytes = Infinity): unknown {
  let out: unknown = structuredClone(doc);
  let size = Number.isFinite(maxBytes) ? jsonBytes(out) : 0;
  let work = 0;
  /** The size of a value an operation adds or takes away; refuses the patch once they add up to too much work. */
  const measured = (v: unknown): number => {
    const n = jsonBytes(v);
    work += n;
    if (work > PATCH_WORK_FACTOR * maxBytes)
      throw new PatchError(
        `the patch copies, replaces and removes more than ${PATCH_WORK_FACTOR * maxBytes} bytes in all; change smaller pieces, or send it in several patches`,
      );
    return n;
  };
  /** Counts a value about to be added; refuses it when the document would grow past maxBytes. */
  const grow = (v: unknown): void => {
    if (!Number.isFinite(maxBytes)) return;
    size += measured(v);
    if (size > maxBytes)
      throw new PatchError(`the document would grow past ${maxBytes} bytes, more than a part may hold`);
  };
  const shrink = (v: unknown): void => {
    if (Number.isFinite(maxBytes)) size -= measured(v);
  };
  for (const [i, op] of ops.entries()) {
    try {
      switch (op.op) {
        case "add":
          if (op.path === "") shrink(out);
          else {
            // Adding to an object over a key it has replaces that key's value.
            const [c, k] = parent(out, op.path);
            if (!Array.isArray(c) && Object.hasOwn(c, k)) shrink(c[k]);
          }
          grow(op.value);
          out = add(out, op.path, structuredClone(op.value));
          break;
        case "remove":
          shrink(get(out, op.path));
          out = remove(out, op.path);
          break;
        case "replace":
          shrink(get(out, op.path));
          grow(op.value);
          out =
            op.path === ""
              ? structuredClone(op.value)
              : add(remove(out, op.path), op.path, structuredClone(op.value));
          break;
        case "move": {
          if (op.path.startsWith(op.from + "/")) throw new PatchError("cannot move a value into itself");
          const v = get(out, op.from);
          out = add(remove(out, op.from), op.path, v);
          break;
        }
        case "copy": {
          const v = get(out, op.from);
          grow(v);
          out = add(out, op.path, structuredClone(v));
          break;
        }
        case "test":
          if (!equal(get(out, op.path), op.value))
            throw new PatchError(`${op.path} does not hold the tested value`);
          break;
      }
    } catch (e) {
      if (e instanceof PatchError) throw new PatchError(`operation ${i} (${op.op}): ${e.message}`);
      throw e;
    }
  }
  return out;
}
