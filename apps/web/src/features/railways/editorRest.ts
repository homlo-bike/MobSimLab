/**
 * The view of the railway being edited, apart from its map layers (editorLayers.ts), as it crosses from the
 * engine's worker to the page. On a national network that part of the view is 10 to 19 MB of JSON (the tracks
 * with their centre lines, the generated signals, the checks), though a drag changes one track (Syria, 282
 * tracks, 17 Dec). The engine keeps what it answered the build before (rail-design `view::ViewSent`) and
 * answers only the members and list entries that changed; the page keeps the others as they were. Each worker's
 * engine answers one editor, which applies every answer in the order it came, so the two stay in step.
 */

/**
 * The view without layers after the one before, as JSON text (`RailDesigner.build_patch`): an array with each
 * member as `[key, 0]` (the same as before), `[key, 1, value]` (new), or for a list `[key, 2, places, entries]`:
 * for each entry its place in the list before, or -1 for the next of `entries`, the new ones.
 */
export type RestPatch = string;

type MemberPatch =
  | [key: string, kind: 0]
  | [key: string, kind: 1, value: unknown]
  | [key: string, kind: 2, places: number[], entries: unknown[]];

/**
 * Purpose: the view (without layers) on the page from what changed in each build: the members and entries that
 * did not change are the same objects as before; only the new ones are parsed.
 */
export class RestState {
  private view: Record<string, unknown> = {};

  /** Purpose: the view of a build. Side effects: remembers it for the next build. */
  apply(patch: RestPatch): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const m of JSON.parse(patch) as MemberPatch[]) {
      const key = m[0];
      if (m[1] === 0) {
        if (!(key in this.view))
          throw new Error(`the rail engine sent "${key}" as unchanged, but it was never sent`);
        out[key] = this.view[key];
      } else if (m[1] === 1) out[key] = m[2];
      else {
        const before = this.view[key];
        const was: unknown[] = Array.isArray(before) ? before : [];
        const added = m[3];
        let next = 0;
        out[key] = m[2].map((k) => {
          if (k < 0) return added[next++];
          if (k >= was.length)
            throw new Error(`the rail engine kept entry ${k} of "${key}", which has ${was.length}`);
          return was[k];
        });
      }
    }
    this.view = out;
    return out;
  }
}
