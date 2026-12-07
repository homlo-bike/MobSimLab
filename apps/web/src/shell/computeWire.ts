/**
 * How the messages of an engine that runs on the server travel (shell/serverWorker.ts and
 * apps/api/src/compute): as Socket.IO events, which carry binary data only as plain bytes. A typed array (the noise
 * map's pictures, say) is wrapped with its type on the way and made again on arrival.
 */

/** The typed arrays a message may carry. */
const TYPED = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
} as const;
type TypedName = keyof typeof TYPED;

/** A wrapped typed array. */
interface Wrapped {
  $typed: TypedName;
  data: ArrayBuffer | Uint8Array;
}

const isWrapped = (v: object): v is Wrapped =>
  "$typed" in v && typeof (v as Wrapped).$typed === "string" && (v as Wrapped).$typed in TYPED && "data" in v;

/** Purpose: the name of a typed array's type, or null for anything else. */
function typedName(v: unknown): TypedName | null {
  if (!ArrayBuffer.isView(v) || v instanceof DataView) return null;
  for (const [name, type] of Object.entries(TYPED)) if (v instanceof type) return name as TypedName;
  return null;
}

/** Purpose: a message with each typed array wrapped with its type, ready to send. Other values stay. */
export function encodeMessage(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  const name = typedName(v);
  if (name) {
    const a = v as ArrayBufferView;
    return {
      $typed: name,
      data: new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice(),
    } satisfies Wrapped;
  }
  if (v instanceof ArrayBuffer) return v;
  if (Array.isArray(v)) return v.map(encodeMessage);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = encodeMessage(x);
  return out;
}

/** Purpose: a message as it was sent: the wrapped typed arrays made again. */
export function decodeMessage(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v.map(decodeMessage);
  if (isWrapped(v)) {
    const d = v.data;
    const bytes =
      d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    // A copy on its own buffer, so the length in elements is right for every type.
    const own = bytes.slice().buffer;
    const Type = TYPED[v.$typed];
    return new Type(own, 0, own.byteLength / Type.BYTES_PER_ELEMENT);
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = decodeMessage(x);
  return out;
}
