import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Drawing,
  DRAWING_KINDS,
  DrawingConflict,
  type DrawingKind,
  DrawingSaveError,
} from "../projects/drawings";
import {
  DISCARDED_MAX_AGE_MS,
  DRAFT_MAX_AGE_MS,
  type DiscardedDraft,
  type DraftStore,
  type LocalDraft,
  indexedDbDrafts,
  userDrafts,
} from "./localDraft";
import { engineErrorText } from "../i18n/engine";

/** How the project's drawings stand against the server, worst first. */
export type SaveStatus = "conflict" | "failed" | "offline" | "saving" | "saved";

/** Someone else saved a drawing while this person was changing it. */
export interface DrawingClash {
  kind: DrawingKind;
  by: string | null;
  at: string | null;
}

interface Entry {
  doc: unknown;
  /** The JSON last loaded or saved, so an unchanged document is not saved again. */
  json: string;
  /** The JSON of the save on its way, if any. */
  sending: string | null;
  /** Documents sent whose save got no answer: the server may have taken one of them all the same. */
  unanswered: unknown[];
  /** The document as the server has it (last loaded or saved), to see how much a change removes. */
  saved: unknown;
  /** A railway save held because it removes most of the railway, until the person confirms or undoes it. */
  removal: BigRemoval | null;
  /** The JSON the person confirmed saving although it removes most of the railway. */
  allowed: string | null;
  version: number | null;
  /** When the server's version was saved (by anyone), ISO; null when the server has none. */
  savedAt: string | null;
  dirty: boolean;
  inFlight: boolean;
  /** Bumped when the document is replaced from the server, so editors start again from it. */
  generation: number;
  failures: number;
  clash: Drawing | null | undefined;
  error: string | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Writes the local draft a moment after the last change. */
  draftTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Another key the draft brought back still sits under (a closed tab's, when moving it here failed), removed once
   * this tab writes or forgets its own draft of the kind; null: the key without a tab, of older drafts.
   */
  staleTab?: string | null;
}

/** One change the person can undo: a drawing before and after it. */
interface Step {
  kind: DrawingKind;
  before: unknown;
  after: unknown;
  /** When the step last grew, ms. */
  at: number;
}

/**
 * Drawings the person changes on the map or in the schematic, which undo and redo go back and forth through.
 * Results the app works out (published timetables, estimates) and the settings pages are left out.
 */
export const UNDOABLE: ReadonlySet<DrawingKind> = new Set<DrawingKind>([
  "street-lines",
  "railway",
  "plugin-lines",
  "depots",
  "street-setups",
  "junction-setups",
  "signal-corridors",
  "traffic-counts",
  "regions",
  "demand",
  "cargo-bike",
  "schematic",
]);
/**
 * What each undoable drawing looks like with nothing drawn, given the document it is undone from. Undoing the first
 * change of a drawing goes back to "none drawn yet"; once the server has that drawing it cannot be saved as nothing,
 * so this document is saved instead (the server refuses `null`).
 */
const EMPTY_DOCS: Record<string, (from: Record<string, unknown>) => unknown> = {
  "street-lines": () => ({ lines: [] }),
  railway: (from) => ({ origin: from.origin, mode: from.mode, stations: [], tracks: [], switches: [] }),
  "plugin-lines": () => ({ tools: {} }),
  depots: () => ({ depots: [] }),
  "street-setups": () => [],
  "junction-setups": () => [],
  "signal-corridors": () => ({ corridors: [] }),
  "traffic-counts": () => ({ counts: [] }),
  regions: () => ({ regions: [] }),
  demand: () => ({ source: "auto" }),
  "cargo-bike": () => ({}),
  schematic: () => ({ pins: {}, labels: {} }),
};

/** A change that removes most of the railway, held before it is saved: how many objects there were and are. */
export interface BigRemoval {
  kind: DrawingKind;
  /** Stations, tracks and switches the saved railway has. */
  before: number;
  /** Stations, tracks and switches the change leaves. */
  after: number;
}

/** A save is held when it removes more than this share of the railway's objects… */
const BIG_REMOVAL_SHARE = 0.5;
/** …and at least this many of them. */
const BIG_REMOVAL_MIN = 5;

/** Purpose: how many stations, tracks and switches a railway document has (0 for anything else). */
export function railwayObjects(doc: unknown): number {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return 0;
  const d = doc as Record<string, unknown>;
  const n = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return n(d.stations) + n(d.tracks) + n(d.switches);
}

/**
 * Purpose: whether a change of a drawing removes most of the railway (more than half of its stations, tracks and
 * switches, and at least 5 of them), so it is held until the person confirms it. Output: the counts, or null.
 */
export function bigRemoval(kind: DrawingKind, saved: unknown, doc: unknown): BigRemoval | null {
  if (kind !== "railway" || !saved) return null;
  const before = railwayObjects(saved);
  const after = railwayObjects(doc);
  const removed = before - after;
  return removed >= BIG_REMOVAL_MIN && removed > before * BIG_REMOVAL_SHARE ? { kind, before, after } : null;
}

/** Purpose: the empty document of a kind, made from the document it replaces; null for a kind without one. */
export function emptyDoc(kind: DrawingKind, from: unknown): unknown {
  const make = EMPTY_DOCS[kind];
  if (!make) return null;
  return make(
    from && typeof from === "object" && !Array.isArray(from) ? (from as Record<string, unknown>) : {},
  );
}

/** Purpose: a schematic document without its card picture, to compare the planner's edits only. */
function withoutThumb(doc: unknown): unknown {
  if (!doc || typeof doc !== "object") return doc;
  const rest: Record<string, unknown> = { ...(doc as Record<string, unknown>) };
  delete rest.thumb;
  return rest;
}
/** Changes to one drawing closer together than this are one step (a drag sends many), ms. */
const STEP_JOIN_MS = 1000;
/** After an undo or redo the tool opens again from the drawing; what it sends back meanwhile is not a new step, ms. */
const SETTLE_MS = 1500;
/** A window that is seen loads others' saves at most this often; the latest of a burst loads once. */
export const REMOTE_EVERY_MS = 10_000;
/** The longest a window holds edits back while it catches up on others' saves. */
export const CATCH_UP_MS = 15_000;
const MAX_STEPS = 100;

/** Wait after the last change before saving, ms. */
const SAVE_DELAY_MS = 800;
/** Wait after the last change before writing the local draft, ms. */
const DRAFT_DELAY_MS = 250;
const RETRY_MAX_MS = 30_000;

/** At most this many unanswered saves of a drawing are remembered. */
const MAX_UNANSWERED = 4;

/**
 * Purpose: whether two documents are the same JSON, whatever the order of their keys: the server's database keeps
 * keys in an order of its own. Inputs: two values as JSON.stringify would write them (undefined fields are absent).
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== "object" || typeof b !== "object")
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]))
    );
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined);
  const mine = keys(x);
  return mine.length === keys(y).length && mine.every((k) => y[k] !== undefined && sameJson(x[k], y[k]));
}

const empty = (): Entry => ({
  doc: null,
  json: "null",
  sending: null,
  unanswered: [],
  saved: null,
  removal: null,
  allowed: null,
  version: null,
  savedAt: null,
  dirty: false,
  inFlight: false,
  generation: 0,
  failures: 0,
  clash: undefined,
  error: null,
  timer: undefined,
  draftTimer: undefined,
});

/** Purpose: whether the server has everything of a drawing: nothing waits, is on its way, failed or clashed. */
const isSaved = (e: Entry) => !e.dirty && !e.inFlight && e.clash === undefined && !e.error;

/** What the hook needs of the projects API. */
export interface DrawingsApi {
  /** Every drawing of the project, or only the one of `kind`. */
  drawings(projectId: string, kind?: DrawingKind): Promise<Partial<Record<DrawingKind, Drawing>>>;
  saveDrawing(
    projectId: string,
    kind: DrawingKind,
    doc: unknown,
    baseVersion: number | null,
  ): Promise<Drawing>;
}

/** A drawing someone else saved and this window loaded (live changes, 10 §1.2). */
export interface RemoteChange {
  kind: DrawingKind;
  by: string | null;
  /** Counts up, so the same person saving the same drawing again is news too. */
  n: number;
}

/**
 * Purpose: the drawings of one project (street lines, railway, street setups), loaded from the server and saved
 * back a moment after each change (10 §1.2 optimistic locking). Saves of one kind go one at a time, each based on
 * the version the last one returned; when someone else saved first, saving that kind stops until the person
 * keeps their own drawing or takes the other one.
 * Inputs: the projects API, project id, whether the caller may edit (viewers never save), the device's draft store,
 * and the id of the account signed in, which the drafts on this device are kept for (null: kept for no account).
 * Output: the documents and their save status, and the actions on them.
 * Unsaved changes are also kept on this device (IndexedDB) until the server has them, and come back after a
 * reload or a crash: as unsaved changes when the server still has the version they started from, else as a
 * clash the person settles with Keep mine or Use theirs.
 * Side effects: GET and PUT `/api/projects/:id/drawings`; reads and writes the device's drafts; warns before the
 * page closes with unsaved changes.
 */
export function useDrawings(
  api: DrawingsApi,
  projectId: string,
  editable: boolean,
  deviceDrafts: DraftStore | null = defaultDrafts(),
  userId: string | null = null,
) {
  const drafts = useMemo(
    () => (deviceDrafts && userId ? userDrafts(deviceDrafts, userId) : deviceDrafts),
    [deviceDrafts, userId],
  );
  const entries = useRef(new Map<DrawingKind, Entry>());
  const session = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [, setTick] = useState(0);
  const tick = useCallback(() => setTick((n) => n + 1), []);
  const undoStack = useRef<Step[]>([]);
  const redoStack = useRef<Step[]>([]);
  const settle = useRef<{ kind: DrawingKind; until: number } | null>(null);
  const live = useRef({ api, projectId, editable, drafts, userId });
  live.current = { api, projectId, editable, drafts, userId };
  const [restored, setRestored] = useState(0);
  // When the server last answered a load or a save, ms.
  const okAt = useRef(0);
  // Live changes: the newest version someone else saved, per kind, and the kinds a tool is in the middle of
  // changing (a track half drawn, a drag), which load once the tool lets go.
  const newer = useRef(new Map<DrawingKind, { version: number; by: string | null }>());
  const held = useRef(new Set<DrawingKind>());
  // Whether the project's drawings are in; others' saves told before that load right after.
  const ready = useRef(false);
  // Who waits for a kind's save to be answered (`settled`).
  const waiters = useRef(new Map<DrawingKind, ((saved: boolean) => void)[]>());
  // When each kind last loaded someone else's save, and the timer that loads the latest one once it may again.
  const remoteAt = useRef(new Map<DrawingKind, number>());
  const remoteWait = useRef(new Map<DrawingKind, ReturnType<typeof setTimeout>>());
  // When the person last used this window (pointer, keys, wheel, or showing it); 0 until then.
  const activeAt = useRef(0);
  // The drawings loading the saves others made while this window was hidden or left alone: until they are in,
  // the window takes no edits (code review 30 Dec), since an edit on the old drawing could only be refused.
  const catching = useRef(new Set<DrawingKind>());
  // Drawings a tool tried to change while they caught up: the tool opens again from the drawing once it is in.
  const refused = useRef(new Set<DrawingKind>());
  const pressed = useRef(false);
  const [changed, setChanged] = useState<RemoteChange | null>(null);
  // Kinds whose last draft the device refused to keep.
  const unkept = useRef(new Set<DrawingKind>());
  // Changes dropped with Use theirs, kept on this device for a while to bring back.
  const [discarded, setDiscarded] = useState<DiscardedDraft[]>([]);

  /** Keep the unsaved document on this device; forget it once the server has it. */
  const keepDraft = (kind: DrawingKind, e: Entry) => {
    clearTimeout(e.draftTimer);
    const { drafts: store, projectId: pid } = live.current;
    if (!store) return;
    e.draftTimer = setTimeout(() => {
      e.draftTimer = undefined;
      const pending = e.dirty || e.inFlight || e.clash !== undefined || !!e.error;
      if (pending) writeDraft(kind, e.doc, e.version);
      else {
        store.remove(pid, kind, store.tab).catch(() => undefined);
        forgetStale(kind, e);
        // Nothing of this kind waits any more, so nothing is missing on the device either.
        if (unkept.current.delete(kind)) tick();
      }
    }, DRAFT_DELAY_MS);
  };

  /**
   * Purpose: write this tab's draft of a kind now, and note whether the device took it, so the save details never
   * say changes are kept on this device when they are not (a full disk, a private window).
   */
  const writeDraft = (kind: DrawingKind, doc: unknown, baseVersion: number | null) => {
    const { drafts: store, projectId: pid } = live.current;
    if (!store) return;
    const mine = session.current;
    store.put(pid, { kind, doc, baseVersion, at: Date.now(), tab: store.tab }).then(
      () => {
        if (session.current !== mine) return;
        // The copy under this tab is newer now than one left under another key.
        const e = entries.current.get(kind);
        if (e) forgetStale(kind, e);
        if (!unkept.current.delete(kind)) return;
        tick();
      },
      () => {
        if (session.current !== mine || unkept.current.has(kind)) return;
        unkept.current.add(kind);
        tick();
      },
    );
  };

  /** Purpose: remove the other key a brought-back draft of a kind still sits under, if any. */
  const forgetStale = (kind: DrawingKind, e: Entry) => {
    const { drafts: store, projectId: pid } = live.current;
    if (!store || e.staleTab === undefined) return;
    store.remove(pid, kind, e.staleTab ?? undefined).catch(() => undefined);
    e.staleTab = undefined;
  };

  // The save's callbacks reach the latest keepDraft through this, as with loadRemoteRef.
  const keepDraftRef = useRef(keepDraft);
  keepDraftRef.current = keepDraft;

  const entry = (kind: DrawingKind) => {
    let e = entries.current.get(kind);
    if (!e) entries.current.set(kind, (e = empty()));
    return e;
  };

  /** Purpose: tell those waiting for a kind's save (`settled`) how it ended, once none is on its way. */
  const answer = useCallback((kind: DrawingKind) => {
    const e = entries.current.get(kind);
    if (e?.inFlight) return;
    const all = waiters.current.get(kind) ?? [];
    waiters.current.delete(kind);
    for (const f of all) f(!e || isSaved(e));
  }, []);

  const push = useCallback(
    (kind: DrawingKind) => {
      const e = entries.current.get(kind);
      if (!e || !e.dirty || e.inFlight || e.clash !== undefined || !live.current.editable) return;
      clearTimeout(e.timer);
      e.timer = undefined;
      const mine = session.current;
      const { api: client, projectId: pid } = live.current;
      const doc = e.doc;
      const json = JSON.stringify(doc);
      // A change that removes most of the railway waits for the person to confirm it (or undo it).
      const big = e.allowed === json ? null : bigRemoval(kind, e.saved, doc);
      if (big) {
        e.removal = big;
        tick();
        return;
      }
      e.removal = null;
      e.inFlight = true;
      e.sending = json;
      e.dirty = false;
      tick();
      client.saveDrawing(pid, kind, doc, e.version).then(
        (d) => {
          if (session.current !== mine) return;
          e.inFlight = false;
          e.sending = null;
          e.version = d.version;
          e.savedAt = d.updatedAt ?? null;
          okAt.current = Date.now();
          e.json = json;
          e.saved = doc;
          e.unanswered = [];
          e.allowed = null;
          e.failures = 0;
          e.error = null;
          if (e.dirty) push(kind);
          else keepDraftRef.current(kind, e);
          // Someone else saved meanwhile: their version is newer than this one only if they saved after.
          loadRemoteRef.current(kind);
          answer(kind);
          tick();
        },
        (err: unknown) => {
          if (session.current !== mine) return;
          e.inFlight = false;
          e.sending = null;
          e.dirty = true;
          // Someone saved the very same drawing (this person's other tab, or this window's own save whose answer
          // never came, say): nothing to choose between, so this window takes the server's version and goes on.
          const cur = err instanceof DrawingConflict ? err.current : null;
          const known = cur ? [doc, ...e.unanswered].find((d) => sameJson(d, cur.doc)) : undefined;
          if (err instanceof DrawingConflict) e.unanswered = [];
          if (cur && known !== undefined) {
            e.version = cur.version;
            e.savedAt = cur.updatedAt ?? null;
            e.json = JSON.stringify(known);
            e.saved = cur.doc;
            e.failures = 0;
            e.error = null;
            e.dirty = JSON.stringify(e.doc) !== e.json;
            okAt.current = Date.now();
            if (e.dirty) push(kind);
            else keepDraftRef.current(kind, e);
            loadRemoteRef.current(kind);
            answer(kind);
            tick();
            return;
          }
          if (err instanceof DrawingConflict) e.clash = err.current;
          else if (err instanceof DrawingSaveError && !err.retry) e.error = err.message;
          else {
            e.failures++;
            e.error = null;
            // The first is the likeliest to have reached the server before the connection went, so it stays.
            if (e.unanswered.at(-1) !== doc) e.unanswered.push(doc);
            if (e.unanswered.length > MAX_UNANSWERED) e.unanswered.splice(1, 1);
            const wait = Math.min(RETRY_MAX_MS, 2000 * 2 ** (e.failures - 1));
            e.timer = setTimeout(() => push(kind), wait);
          }
          answer(kind);
          tick();
        },
      );
    },
    [tick, answer],
  );

  /** Purpose: replace a document and save it shortly after the last change. */
  const apply = (kind: DrawingKind, doc: unknown) => {
    const e = entry(kind);
    e.doc = doc;
    const json = JSON.stringify(doc);
    const changed = json !== (e.sending ?? e.json);
    if (!changed || e.removal) {
      e.removal = null;
      if (changed) tick();
    }
    if (!changed) {
      if (e.dirty) {
        e.dirty = false;
        tick();
      }
      return;
    }
    if (!live.current.editable) return;
    const was = e.dirty;
    e.dirty = true;
    keepDraft(kind, e);
    if (e.clash === undefined && e.failures === 0) {
      clearTimeout(e.timer);
      e.timer = setTimeout(() => push(kind), SAVE_DELAY_MS);
    }
    if (!was) tick();
  };

  /** Purpose: remember a change for undo; quick changes to one drawing (a drag) make one step. */
  const record = (kind: DrawingKind, doc: unknown) => {
    const before = entries.current.get(kind)?.doc ?? null;
    if (JSON.stringify(before) === JSON.stringify(doc)) return;
    // The schematic's card picture follows the drawing by itself: a change of it alone is no step to undo.
    if (kind === "schematic" && JSON.stringify(withoutThumb(before)) === JSON.stringify(withoutThumb(doc)))
      return;
    const now = Date.now();
    const s = settle.current;
    if (s && s.kind === kind && now < s.until) return;
    settle.current = null;
    const top = undoStack.current.at(-1);
    if (top && top.kind === kind && now - top.at < STEP_JOIN_MS) {
      top.after = doc;
      top.at = now;
    } else {
      undoStack.current.push({ kind, before, after: doc, at: now });
      if (undoStack.current.length > MAX_STEPS) undoStack.current.shift();
    }
    const changed = redoStack.current.length > 0 || undoStack.current.length === 1;
    redoStack.current = [];
    if (changed) tick();
  };

  /** Purpose: take a step off one stack, put its drawing back, and keep it on the other stack. */
  const step = (from: Step[], to: Step[], side: "before" | "after") => {
    if (!live.current.editable) return;
    const last = from[from.length - 1];
    if (last && catching.current.has(last.kind)) return;
    const st = from.pop();
    if (!st) return;
    to.push({ ...st, at: 0 });
    let doc = st[side];
    // Back to "none drawn yet" after the server got the drawing: save it empty, since nothing cannot be saved.
    const e = entry(st.kind);
    if (doc === null && (e.version !== null || e.inFlight))
      doc = emptyDoc(st.kind, st[side === "before" ? "after" : "before"]);
    apply(st.kind, doc);
    // The tool showing this drawing opens again from it.
    entry(st.kind).generation++;
    settle.current = { kind: st.kind, until: Date.now() + SETTLE_MS };
    tick();
  };

  /**
   * Purpose: load a drawing someone else saved, when this window has nothing of its own waiting for it. With
   * changes of its own, the next save is refused and the person chooses (the clash banner), as before.
   */
  const loadRemote = (kind: DrawingKind, catchUp = false) => {
    const want = newer.current.get(kind);
    if (!want || !ready.current) return;
    const e = entries.current.get(kind);
    if (e && want.version <= (e.version ?? 0)) {
      newer.current.delete(kind);
      return;
    }
    if (e && (e.dirty || e.inFlight || e.clash !== undefined)) return;
    // A catch-up goes even while a button is down: the window takes no edits until it is in.
    if (held.current.has(kind) || (pressed.current && !catchUp)) return;
    if (catching.current.has(kind)) return;
    // A window nobody sees loads nobody's saves: the latest loads once when it is shown again (below). A tab left
    // open in the background on a project agents were editing downloaded and rebuilt the whole railway after each
    // of their saves, many a minute, for two days (Webtop, 30 Dec: about 175% of a core for two Chrome tabs).
    if (document.visibilityState === "hidden") return;
    // One that is seen but left alone loads others' saves at most every REMOTE_EVERY_MS: the latest of a burst
    // loads once. While the person uses the window (or has just come back to it) each save loads at once, so an
    // edit never starts from a drawing that is behind, which would only end in a refused save and the clash banner.
    const now = Date.now();
    const since = now - (remoteAt.current.get(kind) ?? 0);
    if (!catchUp && now - activeAt.current > REMOTE_EVERY_MS && since < REMOTE_EVERY_MS) {
      if (!remoteWait.current.has(kind))
        remoteWait.current.set(
          kind,
          setTimeout(() => {
            remoteWait.current.delete(kind);
            loadRemoteRef.current(kind);
          }, REMOTE_EVERY_MS - since),
        );
      return;
    }
    const waiting = remoteWait.current.get(kind);
    if (waiting !== undefined) {
      clearTimeout(waiting);
      remoteWait.current.delete(kind);
    }
    remoteAt.current.set(kind, now);
    const mine = session.current;
    const { api: client, projectId: pid } = live.current;
    let cap: ReturnType<typeof setTimeout> | undefined;
    const caughtUp = () => {
      clearTimeout(cap);
      if (session.current !== mine || !catching.current.delete(kind)) return;
      if (refused.current.delete(kind)) entry(kind).generation++;
      tick();
      // Saves that came while it loaded.
      if (newer.current.has(kind)) loadRemoteRef.current(kind);
    };
    if (catchUp) {
      catching.current.add(kind);
      // A load that never answers (say after the computer wakes) stops holding edits back after CATCH_UP_MS; a
      // change made then on the old drawing is refused by the server and the clash banner lets the person choose.
      cap = setTimeout(caughtUp, CATCH_UP_MS);
      tick();
    }
    void client.drawings(pid, kind).then((all) => {
      const d = all[kind];
      const now = entry(kind);
      if (session.current !== mine || !d || d.version <= (now.version ?? 0)) return caughtUp();
      if (now.dirty || now.inFlight || now.clash !== undefined) return caughtUp();
      if (held.current.has(kind) || (pressed.current && !catching.current.has(kind))) return caughtUp();
      if ((newer.current.get(kind)?.version ?? 0) <= d.version) newer.current.delete(kind);
      now.doc = d.doc;
      now.json = JSON.stringify(d.doc);
      now.saved = d.doc;
      now.removal = null;
      now.version = d.version;
      now.savedAt = d.updatedAt ?? null;
      now.error = null;
      // The tool showing it opens again from the new drawing; undo no longer goes back over someone else's work.
      now.generation++;
      undoStack.current = undoStack.current.filter((x) => x.kind !== kind);
      redoStack.current = redoStack.current.filter((x) => x.kind !== kind);
      setChanged((c) => ({
        kind,
        by: d.updatedBy?.agent?.client ?? d.updatedBy?.displayName ?? want.by,
        n: (c?.n ?? 0) + 1,
      }));
      tick();
      caughtUp();
    }, caughtUp);
  };
  const loadRemoteRef = useRef(loadRemote);
  loadRemoteRef.current = loadRemote;

  // Shown again, or used again after being left alone: the latest of the saves others made meanwhile loads at
  // once, for each drawing, before the person can change anything.
  useEffect(() => {
    const active = () => {
      const idle = Date.now() - activeAt.current > REMOTE_EVERY_MS;
      activeAt.current = Date.now();
      if (idle) for (const k of newer.current.keys()) loadRemoteRef.current(k, true);
    };
    const shown = () => {
      if (document.visibilityState === "hidden") return;
      activeAt.current = 0;
      active();
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "focus"] as const;
    for (const e of events) window.addEventListener(e, active, { capture: true, passive: true });
    document.addEventListener("visibilitychange", shown);
    const waits = remoteWait.current;
    return () => {
      for (const e of events) window.removeEventListener(e, active, { capture: true });
      document.removeEventListener("visibilitychange", shown);
      for (const t of waits.values()) clearTimeout(t);
      waits.clear();
    };
  }, []);

  // A drag on the map or a panel is never cut short by someone else's change: it loads once the button is up.
  // A button let go outside the window sends no pointerup here, which left the window loading nobody's saves
  // until the next click, and its next save clashed (code review 21 Dec, D8): the pointer moving with no button
  // down, or the window hidden, counts as let go too.
  useEffect(() => {
    const down = () => {
      pressed.current = true;
    };
    const up = () => {
      if (!pressed.current) return;
      pressed.current = false;
      for (const k of newer.current.keys()) loadRemoteRef.current(k);
    };
    const move = (e: PointerEvent) => {
      if (pressed.current && e.buttons === 0) up();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") up();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("pointermove", move, true);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("pointermove", move, true);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);

  // The project this hook has been told it may edit, which loads it again once (see the load below).
  const [editableFor, setEditableFor] = useState<string | null>(editable ? projectId : null);
  if (editable && editableFor !== projectId) setEditableFor(projectId);
  const editableSeen = editableFor === projectId;

  // Load on open; on leaving the project, send what is still waiting.
  useEffect(() => {
    const mine = ++session.current;
    ready.current = false;
    entries.current = new Map();
    newer.current = new Map();
    setChanged(null);
    undoStack.current = [];
    redoStack.current = [];
    settle.current = null;
    for (const w of remoteWait.current.values()) clearTimeout(w);
    remoteWait.current.clear();
    remoteAt.current.clear();
    catching.current.clear();
    refused.current.clear();
    setLoaded(false);
    setLoadError(null);
    setRestored(0);
    unkept.current = new Set();
    setDiscarded([]);
    const store = live.current.drafts;
    // Other tabs leave this tab's drafts of the project alone while it has the project open.
    const leave = store && live.current.editable ? store.enter(projectId) : () => undefined;
    const local: Promise<BroughtBack[]> =
      store && live.current.editable
        ? Promise.resolve(store.adoptUnowned?.(projectId))
            .catch(() => undefined)
            .then(() => leftDrafts(store, projectId))
            .catch(() => [])
        : Promise.resolve([]);
    // Read once the drafts are sorted, which may have kept older drafts of closed tabs as dropped changes.
    if (store && live.current.editable)
      void local
        .then(() => keptDiscarded(store, projectId))
        .then(
          (d) => session.current === mine && setDiscarded(d),
          () => undefined,
        );
    Promise.all([live.current.api.drawings(projectId), local]).then(
      ([all, kept]) => {
        if (session.current !== mine) return;
        okAt.current = Date.now();
        for (const [k, d] of Object.entries(all) as [DrawingKind, Drawing][]) {
          const e = entry(k);
          e.doc = d.doc;
          e.json = JSON.stringify(d.doc);
          e.saved = d.doc;
          e.version = d.version;
          e.savedAt = d.updatedAt ?? null;
        }
        // Changes left on this device by a reload, a closed tab or a crash.
        let back = 0;
        for (const draft of kept) {
          const e = entry(draft.kind);
          if (Date.now() - draft.at > DRAFT_MAX_AGE_MS || sameJson(draft.doc, e.doc)) {
            store?.remove(projectId, draft.kind, draft.tab).catch(() => undefined);
            if (draft.staleTab !== undefined && draft.staleTab !== draft.tab)
              store?.remove(projectId, draft.kind, draft.staleTab ?? undefined).catch(() => undefined);
            continue;
          }
          back++;
          if (draft.staleTab !== undefined) e.staleTab = draft.staleTab;
          const server = all[draft.kind];
          if ((server?.version ?? null) === draft.baseVersion) {
            // The server still has the version the change started from: it is simply unsaved.
            e.doc = draft.doc;
            e.dirty = true;
            e.timer = setTimeout(() => push(draft.kind), SAVE_DELAY_MS);
          } else {
            // Someone saved since: the person chooses, as with any clash.
            e.doc = draft.doc;
            e.version = draft.baseVersion;
            e.clash = server ?? null;
          }
        }
        setRestored(back);
        setLoaded(true);
        ready.current = true;
        // Saves told while it loaded, unless they were in it.
        for (const k of [...newer.current.keys()]) loadRemoteRef.current(k, !pressed.current);
      },
      (err: unknown) => {
        if (session.current === mine) setLoadError(engineErrorText(err));
      },
    );
    const map = entries;
    const waiting = waiters.current;
    return () => {
      ready.current = false;
      for (const all of waiting.values()) for (const f of all) f(false);
      waiting.clear();
      // Someone else signed in on this page: what is left unsaved stays the last person's draft, never this one's save.
      const sameUser = live.current.userId === userId;
      const writes: Promise<void>[] = [];
      for (const [k, e] of map.current) {
        clearTimeout(e.timer);
        // The draft is written now rather than lost with the timer.
        if (e.draftTimer !== undefined && (e.dirty || e.inFlight)) {
          clearTimeout(e.draftTimer);
          if (store)
            writes.push(
              store
                .put(projectId, {
                  kind: k,
                  doc: e.doc,
                  baseVersion: e.version,
                  at: Date.now(),
                  tab: store.tab,
                })
                .catch(() => undefined),
            );
        }
        if (
          e.dirty &&
          !e.inFlight &&
          e.clash === undefined &&
          !e.removal &&
          live.current.editable &&
          sameUser
        )
          void live.current.api.saveDrawing(projectId, k, e.doc, e.version).catch(() => undefined);
      }
      // Other tabs may take this tab's drafts over once it has left, so only after the last ones are written.
      void Promise.all(writes).then(leave);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the session counter is meant to be read when the cleanup runs
      session.current++;
    };
    // Loaded again once the project turns out to be editable (the caller cannot tell before the project has
    // loaded), so the drafts on this device come back; not again when it stops being editable.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loaded once per project, retry and first edit right; `push` reads the entries when it runs
  }, [projectId, attempt, editableSeen, userId]);

  const unsaved = [...entries.current.values()].some((e) => e.dirty || e.inFlight);
  useEffect(() => {
    if (!unsaved || !editable) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved, editable]);

  const all = [...entries.current.entries()];
  const clashAt = all.find(([, e]) => e.clash !== undefined);
  const pending = all.filter(([, e]) => e.dirty || e.inFlight).length;
  const savedAt = all.reduce<string | null>(
    (latest, [, e]) => (e.savedAt && (!latest || e.savedAt > latest) ? e.savedAt : latest),
    null,
  );
  const status: SaveStatus = clashAt
    ? "conflict"
    : all.some(([, e]) => e.error)
      ? "failed"
      : all.some(([, e]) => e.failures > 0)
        ? "offline"
        : unsaved
          ? "saving"
          : "saved";

  return {
    loaded,
    loadError,
    /** Try loading again after a failure. */
    reload: () => setAttempt((n) => n + 1),
    /** How many drawings came back from this device's unsaved changes when the project opened. */
    restored,
    status,
    /** How many drawings have changes the server does not have yet (they are also kept on this device). */
    pending,
    /** When the newest drawing the server has was saved, by anyone, ISO; null before anything was saved. */
    savedAt,
    /** When the server last answered a load or a save, ms (0: not yet). */
    okAt: okAt.current,
    /** The first save error the server gave, when it will not help to try again. */
    error: all.find(([, e]) => e.error)?.[1].error ?? null,
    clash: clashAt
      ? ({
          kind: clashAt[0],
          by: clashAt[1].clash?.updatedBy?.agent?.client ?? clashAt[1].clash?.updatedBy?.displayName ?? null,
          at: clashAt[1].clash?.updatedAt ?? null,
        } satisfies DrawingClash)
      : null,
    /** Purpose: the document of a kind, or null if none was drawn yet. */
    doc: <T>(kind: DrawingKind): T | null => (entries.current.get(kind)?.doc as T | undefined) ?? null,
    /** Purpose: a key that changes when the document was replaced from the server. */
    generation: (kind: DrawingKind) => entries.current.get(kind)?.generation ?? 0,
    /** Purpose: replace a document; it is saved shortly after the last change, and can be undone. */
    set: (kind: DrawingKind, doc: unknown) => {
      // Catching up on others' saves: the tool opens again from the new drawing once it is in.
      if (catching.current.has(kind)) {
        refused.current.add(kind);
        return;
      }
      if (live.current.editable && UNDOABLE.has(kind)) record(kind, doc);
      apply(kind, doc);
    },
    /** Others' saves made while this window was hidden or left alone are loading: it takes no edits meanwhile. */
    catchingUp: catching.current.size > 0,
    canUndo: editable && undoStack.current.length > 0,
    canRedo: editable && redoStack.current.length > 0,
    /** Purpose: go back one change; the tool showing that drawing opens again from it. */
    undo: () => step(undoStack.current, redoStack.current, "before"),
    /** Purpose: make the last undone change again. */
    redo: () => step(redoStack.current, undoStack.current, "after"),
    /**
     * Purpose: someone else saved a drawing (the live connection says so): load it now, or once this window's
     * own change of it is saved or settled, or once the tool lets go of it.
     */
    remoteSaved: (kind: DrawingKind, version: number, by: string | null) => {
      const have = entries.current.get(kind)?.version ?? 0;
      const known = newer.current.get(kind)?.version ?? 0;
      if (version <= have || version <= known) return;
      newer.current.set(kind, { version, by });
      loadRemote(kind);
    },
    /**
     * Purpose: the version the server has of each drawing, told when the live connection (re)opens: load those newer
     * than this window's, whose saves it was never told of. The window takes no edits of them until they are in,
     * unless the person is in the middle of a drag.
     */
    serverVersions: (versions: Record<string, number>) => {
      for (const [k, version] of Object.entries(versions)) {
        if (!DRAWING_KINDS.has(k)) continue;
        const kind = k as DrawingKind;
        if (version <= (entries.current.get(kind)?.version ?? 0)) continue;
        if (version > (newer.current.get(kind)?.version ?? 0)) newer.current.set(kind, { version, by: null });
        loadRemote(kind, !pressed.current);
      }
    },
    /** Purpose: a tool is in the middle of a change (a track half drawn): someone else's waits until it is done. */
    hold: (kind: DrawingKind, on: boolean) => {
      if (on) held.current.add(kind);
      else if (held.current.delete(kind)) loadRemote(kind);
    },
    /** The last drawing someone else changed that this window loaded, to say so. */
    changed,
    /** A change that removes most of the railway, held until the person saves it anyway or undoes it. */
    removal: all.find(([, e]) => e.removal)?.[1].removal ?? null,
    /** Purpose: save the held change that removes most of the railway after all. */
    saveRemoval: () => {
      for (const [k, e] of entries.current) {
        if (!e.removal) continue;
        e.allowed = JSON.stringify(e.doc);
        e.removal = null;
        push(k);
      }
      tick();
    },
    /** Purpose: the version of a drawing this window has (null: never saved), for a restore to be based on. */
    versionOf: (kind: DrawingKind) => entries.current.get(kind)?.version ?? null,
    /**
     * Purpose: save a drawing's waiting changes now and wait for the server's answer. Output: whether the server has
     * everything (false: the save failed, clashed, or is held for the person to confirm).
     */
    settled: (kind: DrawingKind): Promise<boolean> => {
      push(kind);
      const e = entries.current.get(kind);
      if (!e?.inFlight) return Promise.resolve(!e || isSaved(e));
      return new Promise((ok) => waiters.current.set(kind, [...(waiters.current.get(kind) ?? []), ok]));
    },
    /** Purpose: after a refused save (say an expired session), send every unsaved drawing again. */
    retry: () => {
      for (const [k, e] of entries.current) {
        if (!e.error) continue;
        e.error = null;
        e.failures = 0;
        e.dirty = true;
        push(k);
      }
      tick();
    },
    /**
     * Purpose: send at once the drawings waiting to try again after a failed save (the device or the server is
     * back), instead of when their wait ends.
     */
    resume: () => {
      for (const [k, e] of entries.current) {
        if (e.failures === 0 || e.inFlight || !e.dirty || e.error) continue;
        clearTimeout(e.timer);
        e.timer = undefined;
        push(k);
      }
    },
    /** Changes dropped with Use theirs in the last 7 days, newest first, which can be brought back. */
    discarded: [...discarded].sort((a, b) => b.at - a.at),
    /**
     * Purpose: bring back the changes of a kind dropped with Use theirs: they replace the drawing (as a change that
     * can be undone, and the version they replace stays in the version history) and are forgotten on this device.
     */
    /** Whether dropped changes can be brought back now: not by a viewer, nor while their drawing has a clash. */
    canBringBack: (d: DiscardedDraft) => editable && entries.current.get(d.kind)?.clash === undefined,
    bringBack: (d: DiscardedDraft) => {
      const kind = d.kind;
      if (!live.current.editable || entries.current.get(kind)?.clash !== undefined) return;
      if (UNDOABLE.has(kind)) record(kind, d.doc);
      apply(kind, d.doc);
      entry(kind).generation++;
      setDiscarded((all) => all.filter((x) => x !== d));
      live.current.drafts?.removeDiscarded(projectId, d).catch(() => undefined);
      tick();
    },
    /** Whether this tab's unsaved changes are kept on this device (false: the device refused them, or has no room). */
    keptOnDevice: live.current.drafts !== null && unkept.current.size === 0,
    /** Purpose: after a clash, save this person's drawing over the other one. */
    keepMine: () => {
      if (!clashAt) return;
      const [k, e] = clashAt;
      e.version = e.clash?.version ?? null;
      e.saved = e.clash?.doc ?? null;
      e.clash = undefined;
      e.dirty = true;
      push(k);
    },
    /**
     * Purpose: after a clash, drop this person's changes and open the other drawing. The dropped changes are kept on
     * this device for 7 days, to bring back.
     */
    takeTheirs: () => {
      if (!clashAt) return;
      const [kind, e] = clashAt;
      const store = live.current.drafts;
      if (JSON.stringify(e.doc) !== JSON.stringify(e.clash?.doc ?? null)) {
        // Offered to bring back at once, so they stay at hand while the page is open even if the device refuses them.
        const d: DiscardedDraft = { kind, doc: e.doc, at: Date.now() };
        setDiscarded((all) => [...all, d]);
        const mine = session.current;
        if (!store) unkept.current.add(kind);
        store?.putDiscarded(projectId, d).catch(() => {
          if (session.current !== mine) return;
          unkept.current.add(kind);
          tick();
        });
      }
      e.doc = e.clash?.doc ?? null;
      e.json = JSON.stringify(e.doc);
      e.saved = e.doc;
      e.removal = null;
      e.version = e.clash?.version ?? null;
      e.savedAt = e.clash?.updatedAt ?? null;
      e.clash = undefined;
      e.dirty = false;
      e.generation++;
      // Undo no longer goes back over someone else's work, as when their save loads by itself.
      undoStack.current = undoStack.current.filter((x) => x.kind !== kind);
      redoStack.current = redoStack.current.filter((x) => x.kind !== kind);
      keepDraft(clashAt[0], e);
      tick();
    },
  };
}

export type Drawings = ReturnType<typeof useDrawings>;

/** At most this many dropped changes of one kind are kept, and as many older drafts left by closed tabs. */
const MAX_DISCARDED_PER_KIND = 3;

/** A draft brought back, with the other key it still sits under when moving it to this tab's key failed. */
type BroughtBack = LocalDraft & { staleTab?: string | null };

/**
 * Purpose: the drafts of a project this tab brings back: its own, and those of tabs that are closed (or crashed) or
 * no longer have the project open, which it takes over (kept under this tab, then removed from the other) while no
 * other tab does the same. Drafts of a tab that has the project open are left to it. When the browser has no Web
 * Locks to tell which tabs are open, every tab's drafts are taken over, as before tabs kept theirs apart (a tab
 * keeps its id across reloads, so its own come back either way). When there is more than one draft of a kind, the
 * newest comes back and the others are kept as dropped changes, to bring back by hand (those past the 30 days a
 * draft is kept are dropped). A step that fails leaves the draft where it was; it never keeps the others back.
 */
async function leftDrafts(store: DraftStore, projectId: string): Promise<BroughtBack[]> {
  return store.exclusive(projectId, async () => {
    const [all, open] = await Promise.all([store.list(projectId), store.openTabs(projectId)]);
    const now = Date.now();
    const left = all.filter((d) => d.tab === store.tab || !d.tab || open === null || !open.has(d.tab));
    const newest = new Map<DrawingKind, BroughtBack>();
    // Older drafts of this tab already kept as dropped changes, before their key took a newer draft.
    const keptFirst = new Set<LocalDraft>();
    const keepLeft = (d: LocalDraft) =>
      store.putDiscarded(projectId, { kind: d.kind, doc: d.doc, at: d.at, keptAt: now, left: true });
    // A draft is removed only once its copy is kept: a device that refuses the copy keeps the draft as it was.
    for (const d of [...left].sort((a, b) => b.at - a.at)) {
      if (keptFirst.has(d)) continue;
      const top = newest.get(d.kind);
      if (!top) {
        if (d.tab === store.tab) {
          newest.set(d.kind, d);
          continue;
        }
        // The copy goes under this tab's key: an older draft of this tab there is kept first, or the copy waits.
        const own = left.find((x) => x.kind === d.kind && x.tab === store.tab);
        if (own && now - own.at <= DRAFT_MAX_AGE_MS) {
          const ok = await keepLeft(own).then(
            () => true,
            () => false,
          );
          if (!ok) {
            newest.set(d.kind, { ...d, staleTab: d.tab ?? null });
            continue;
          }
          keptFirst.add(own);
        }
        const mine: BroughtBack = { ...d, tab: store.tab };
        const copied = await store.put(projectId, mine).then(
          () => true,
          () => false,
        );
        const removed =
          copied &&
          (await store.remove(projectId, d.kind, d.tab).then(
            () => true,
            () => false,
          ));
        // Whichever key is not this tab's is removed later, once this tab writes or forgets its own draft.
        newest.set(
          d.kind,
          copied
            ? removed
              ? mine
              : { ...mine, staleTab: d.tab ?? null }
            : { ...d, staleTab: d.tab ?? null },
        );
        continue;
      }
      // This tab's own older draft sits under the key the newer one was just copied to: that key stays.
      const keyHoldsNewer = d.tab === store.tab && top.tab === store.tab;
      const drop = () => (keyHoldsNewer ? Promise.resolve() : store.remove(projectId, d.kind, d.tab));
      if (now - d.at > DRAFT_MAX_AGE_MS) {
        await drop().catch(() => undefined);
        continue;
      }
      // Kept with the time it was written, and counted apart from changes dropped with Use theirs; the 7 days count
      // from now.
      await keepLeft(d)
        .then(drop)
        .catch(() => undefined);
    }
    return [...newest.values()];
  });
}

/**
 * Purpose: the dropped changes still kept; those kept longer than 7 days, and beyond 3 of a kind (counting changes
 * dropped with Use theirs and older drafts of closed tabs apart), are forgotten.
 */
async function keptDiscarded(store: DraftStore, projectId: string): Promise<DiscardedDraft[]> {
  const all = [...(await store.discarded(projectId))].sort((a, b) => b.at - a.at);
  const now = Date.now();
  const perKind = new Map<string, number>();
  const kept: DiscardedDraft[] = [];
  for (const d of all) {
    const group = `${d.kind}${d.left ? "~left" : ""}`;
    const n = (perKind.get(group) ?? 0) + 1;
    perKind.set(group, n);
    if (now - (d.keptAt ?? d.at) > DISCARDED_MAX_AGE_MS || n > MAX_DISCARDED_PER_KIND)
      store.removeDiscarded(projectId, d).catch(() => undefined);
    else kept.push(d);
  }
  return kept;
}

/** The device's draft store, opened once. */
let shared: DraftStore | null | undefined;
function defaultDrafts(): DraftStore | null {
  if (shared === undefined) shared = indexedDbDrafts();
  return shared;
}
