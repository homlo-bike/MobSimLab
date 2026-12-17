/**
 * The view of the railway being edited, apart from its map layers (editorLayers.ts), sent from the engine's
 * worker as only what changed since the build before. On a national network that part of the view is 10 to 19 MB
 * of JSON (the tracks with their centre lines, the generated signals, the checks), and the page parsed all of it
 * after every edit, though a drag changes one track (Syria, 282 tracks, 17 Dec). The worker compares the view's
 * members, and the entries of its long lists, by their JSON text; the page parses only the new ones and keeps
 * the rest as they were.
 */

/** A long list's entries: an entry's place in the list of the build before, or its JSON text when it is new. */
export interface ListPatch {
  items: (number | string)[];
}

/** What changed in the view (without layers) since the build before, member by member, in the view's order. */
export interface RestPatch {
  /** Nothing is taken from the build before: the page starts again from this one. */
  fresh: boolean;
  /** The worker's number of this build's view, and of the one it was compared with. */
  n: number;
  base: number;
  /** Each member: its key, and its value as JSON text, `null` when the same as before, or a list's changes. */
  members: [key: string, value: string | null | ListPatch][];
}

/** A member this long or longer that is a list is compared entry by entry, characters. */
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
  let i = start;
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
  for (; i < end; i++) {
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

/**
 * Purpose: compare the view of each build with the build before, member by member and a long list entry by
 * entry, by their JSON text. Runs in the engine's worker.
 */
export class RestDiffer {
  private members = new Map<string, string>();
  private lists = new Map<string, Map<string, number[]>>();
  private n = 0;

  /** Purpose: forget the build before, so the next patch is whole (the page lost track of it). */
  reset(): void {
    this.members.clear();
    this.lists.clear();
  }

  /**
   * Purpose: what changed in a view's JSON text (without its layers) since the build before.
   * Side effects: remembers this build for the next.
   */
  diff(text: string): RestPatch {
    const fresh = this.members.size === 0;
    const members: RestPatch["members"] = [];
    const nextMembers = new Map<string, string>();
    const nextLists = new Map<string, Map<string, number[]>>();
    for (const m of jsonEntries(text, 0, text.length)) {
      const key = m.key!;
      const value = text.slice(m.from, m.to);
      nextMembers.set(key, value);
      if (!fresh && this.members.get(key) === value) {
        const kept = this.lists.get(key);
        if (kept) nextLists.set(key, kept);
        members.push([key, null]);
        continue;
      }
      if (value.length < SPLIT_CHARS || value.charCodeAt(0) !== 91) {
        members.push([key, value]);
        continue;
      }
      const before = fresh ? undefined : this.lists.get(key);
      const places = new Map<string, number[]>();
      const items: (number | string)[] = [];
      jsonEntries(value, 0, value.length).forEach((e, i) => {
        const item = value.slice(e.from, e.to);
        const was = before?.get(item);
        items.push(was?.length ? was.shift()! : item);
        const same = places.get(item);
        if (same) same.push(i);
        else places.set(item, [i]);
      });
      nextLists.set(key, places);
      members.push([key, { items }]);
    }
    this.members = nextMembers;
    this.lists = nextLists;
    const base = this.n;
    this.n++;
    return { fresh, n: this.n, base, members };
  }
}

/**
 * Purpose: the view (without layers) on the page, brought up to date with each build's patch; the entries and
 * members that did not change stay the same objects.
 */
export class RestState {
  private values = new Map<string, unknown>();
  private n = 0;

  /**
   * Purpose: the view after a build. Throws when the patch refers to entries this page does not have (it then
   * starts again with a whole patch: see `RestDiffer.reset`).
   */
  apply(p: RestPatch): Record<string, unknown> {
    if (p.fresh) this.values.clear();
    else if (p.base !== this.n) throw new Error("rail view: a build was missed");
    const next = new Map<string, unknown>();
    for (const [key, v] of p.members) {
      if (v === null) {
        if (!this.values.has(key)) throw new Error(`rail view: ${key} missing`);
        next.set(key, this.values.get(key));
      } else if (typeof v === "string") next.set(key, JSON.parse(v));
      else {
        const before = this.values.get(key);
        next.set(
          key,
          v.items.map((item) => {
            if (typeof item === "string") return JSON.parse(item) as unknown;
            if (!Array.isArray(before) || item >= before.length) throw new Error(`rail view: ${key} missing`);
            return before[item] as unknown;
          }),
        );
      }
    }
    this.values = next;
    this.n = p.n;
    return Object.fromEntries(next);
  }
}
