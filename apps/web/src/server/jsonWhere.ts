/**
 * Naming the element of a document that the rail engine could not read. The engine reads the document as JSON
 * text and refuses it with the reader's own message ("missing field `x` at line 1 column 229051"), which names no
 * element; an agent that wrote the document by hand cannot find what to fix from that.
 */

/**
 * Purpose: where a character of JSON text is: the keys and list positions down to the innermost object or list
 * around it, then the key or position being read in it (null when between keys).
 */
export function jsonPathAt(text: string, at: number): (string | number | null)[] {
  // Each open object or list, with the key or position being read in it.
  const stack: { list: boolean; key: string | number | null }[] = [];
  let i = 0;
  const end = Math.min(at, text.length);
  while (i < end) {
    const ch = text[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      const top = stack[stack.length - 1];
      // A string where a key goes, followed by a colon, is the key.
      if (top && !top.list && top.key === null && /^\s*:/.test(text.slice(j + 1, j + 8)))
        top.key = JSON.parse(text.slice(i, j + 1)) as string;
      i = j + 1;
      continue;
    }
    if (ch === "{") stack.push({ list: false, key: null });
    else if (ch === "[") stack.push({ list: true, key: 0 });
    else if (ch === "}" || ch === "]") stack.pop();
    else if (ch === ",") {
      const top = stack[stack.length - 1];
      if (top) top.key = top.list ? (top.key as number) + 1 : null;
    }
    i++;
  }
  return stack.map((s) => s.key);
}

/** Purpose: the character a UTF-8 byte position of a text falls on (the reader counts columns in bytes). */
function charAt(text: string, byte: number): number {
  return new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, Math.max(0, byte))).length;
}

const NAMED = /\bat line 1 column (\d+)\b/;

/**
 * Purpose: the engine's refusal of a document, with the element it is about named: its path (stations › 3), and
 * its id and name when it has them. Inputs: the document as sent to the engine, and the error. Output: the
 * message; the engine's own when it names no position.
 */
export function namedReadError(doc: unknown, err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const m = NAMED.exec(msg);
  if (!m) return msg;
  const text = JSON.stringify(doc);
  const at = jsonPathAt(text, charAt(text, Number(m[1]) - 1));
  // The object a field is missing from, or the field that could not be read.
  const field = at.pop() ?? null;
  const path: (string | number)[] = at.map((k) => k ?? "?");
  if (!/missing field/.test(msg) && field !== null) path.push(field);
  if (!path.length) return msg;
  let o: unknown = doc;
  for (const k of at)
    o = o && typeof o === "object" ? (o as Record<string | number, unknown>)[k ?? ""] : undefined;
  const el = o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  const who = [
    typeof el?.id === "number" || typeof el?.id === "string" ? `id ${el.id}` : null,
    typeof el?.name === "string" && el.name ? `"${el.name}"` : null,
  ].filter(Boolean);
  return `${msg.replace(NAMED, "").trim()} in ${path.join(" › ")}${who.length ? ` (${who.join(", ")})` : ""}`;
}
