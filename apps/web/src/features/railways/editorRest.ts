/**
 * The view of the railway being edited, apart from its map layers (editorLayers.ts), as it crosses from the
 * engine's worker to the page. On a national network that part of the view is 10 to 19 MB of JSON (the tracks
 * with their centre lines, the generated signals, the checks), and the page parsed all of it after every edit,
 * though a drag changes one track (Syria, 282 tracks, 17 Dec). The worker sends it cut into its members, and a
 * long list into its entries, as JSON text; the page parses only the pieces whose text it has not seen in the
 * build before and keeps the others as they were. Nothing is remembered between builds in the worker, so the
 * page and the worker cannot get out of step.
 */

/** The view without layers: each member's key and its JSON text, or a long list's entries as JSON text. */
export interface RestPieces {
  members: [key: string, value: string | string[]][];
}

/** A member this long or longer that is a list is cut into its entries, characters. */
const SPLIT_CHARS = 32_768;

/**
 * Purpose: the ranges of the entries of a JSON object or array whose text is `text[start..end)`: for an object,
 * each member's key and the range of its value; for an array, each entry's range. The text is the engine's
 * compact JSON (no white space between entries).
 */
export function jsonEntries(
  text: string,
  start: number,
  end: number,
): { key: string | null; from: number; to: number }[] {
  const out: { key: string | null; from: number; to: number }[] = [];
  const object = text.charCodeAt(start) === 123; // {
  let depth = 0;
  let from = start + 1;
  const close = (to: number) => {
    if (to <= from) return;
    if (!object) {
      out.push({ key: null, from, to });
      return;
    }
    // "key":value; keys are plain strings.
    const k = text.indexOf('"', from + 1);
    out.push({ key: JSON.parse(text.slice(from, k + 1)) as string, from: k + 2, to });
  };
  for (let i = start; i < end; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) {
      // A string: to its closing quote, past escaped characters.
      for (i++; i < end; i++) {
        const s = text.charCodeAt(i);
        if (s === 92) i++;
        else if (s === 34) break;
      }
    } else if (c === 123 || c === 91) depth++;
    else if (c === 125 || c === 93) {
      depth--;
      if (depth === 0) {
        close(i);
        break;
      }
    } else if (c === 44 && depth === 1) {
      close(i);
      from = i + 1;
    }
  }
  return out;
}

/** Purpose: cut a view's JSON text (without its layers) into its members, a long list into its entries (pure). */
export function viewPieces(text: string): RestPieces {
  return {
    members: jsonEntries(text, 0, text.length).map((m) => {
      const value = text.slice(m.from, m.to);
      if (value.length < SPLIT_CHARS || value.charCodeAt(0) !== 91) return [m.key!, value];
      return [m.key!, jsonEntries(value, 0, value.length).map((e) => value.slice(e.from, e.to))];
    }),
  };
}

/**
 * Purpose: the view (without layers) on the page from a build's pieces, parsing only the pieces whose text was
 * not in the build before; the others are the same objects as before.
 */
export class RestState {
  private members = new Map<string, { text: string; value: unknown }>();
  private lists = new Map<string, Map<string, unknown>>();

  /** Purpose: the view of a build. Side effects: remembers its pieces for the next build. */
  apply(p: RestPieces): Record<string, unknown> {
    const members = new Map<string, { text: string; value: unknown }>();
    const lists = new Map<string, Map<string, unknown>>();
    const out: Record<string, unknown> = {};
    for (const [key, v] of p.members) {
      if (typeof v === "string") {
        const was = this.members.get(key);
        const value = was?.text === v ? was.value : (JSON.parse(v) as unknown);
        members.set(key, { text: v, value });
        out[key] = value;
        continue;
      }
      const before = this.lists.get(key);
      const seen = new Map<string, unknown>();
      out[key] = v.map((item) => {
        let value = seen.get(item) ?? before?.get(item);
        if (value === undefined) value = JSON.parse(item) as unknown;
        seen.set(item, value);
        return value;
      });
      lists.set(key, seen);
    }
    this.members = members;
    this.lists = lists;
    return out;
  }
}
