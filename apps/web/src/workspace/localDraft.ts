import type { DrawingKind } from "../projects/drawings";

/** An unsaved drawing kept on this device, with the server version it was based on. */
export interface LocalDraft {
  kind: DrawingKind;
  doc: unknown;
  /** The version the change started from; null for a drawing the server does not have yet. */
  baseVersion: number | null;
  /** When it was written, ms since the epoch. */
  at: number;
  /** The browser tab that wrote it; absent in drafts written before tabs kept theirs apart. */
  tab?: string;
}

/** Changes the person dropped with Use theirs after a clash, kept on this device so they can be brought back. */
export interface DiscardedDraft {
  kind: DrawingKind;
  doc: unknown;
  /** When they were dropped, ms since the epoch. */
  at: number;
}

/**
 * Where unsaved drawings wait on this device until the server has them. Each tab keeps its own, so two tabs of one
 * project never write over or remove each other's.
 */
export interface DraftStore {
  /** This tab's id, which its drafts carry. */
  readonly tab: string;
  /** Every draft of a project, of every tab. */
  list(projectId: string): Promise<LocalDraft[]>;
  /** Keep a draft under its kind and its tab (none: the drafts written before tabs kept theirs apart). */
  put(projectId: string, draft: LocalDraft): Promise<void>;
  remove(projectId: string, kind: DrawingKind, tab?: string): Promise<void>;
  /** The tabs open now, or null when the browser cannot tell (then every other tab's draft counts as left). */
  openTabs(): Promise<Set<string> | null>;
  /** The changes dropped with Use theirs, or left by closed tabs behind a newer draft (one per kind and time). */
  discarded(projectId: string): Promise<DiscardedDraft[]>;
  putDiscarded(projectId: string, d: DiscardedDraft): Promise<void>;
  removeDiscarded(projectId: string, d: DiscardedDraft): Promise<void>;
  /**
   * Purpose: run `fn` while no other tab runs it for the same project, so two tabs opening at once do not both take
   * over the same drafts. Runs it at once when the browser has no Web Locks.
   */
  exclusive<T>(projectId: string, fn: () => Promise<T>): Promise<T>;
}

const DB = "mobsimlab-drafts";
const STORE = "drafts";
/** Drafts older than this are dropped rather than restored, ms (30 days). */
export const DRAFT_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
/** Changes dropped with Use theirs are kept this long, ms (7 days). */
export const DISCARDED_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

/** The key of a draft: the project, the kind and, when it has one, the tab. */
const draftKey = (projectId: string, kind: string, tab?: string) =>
  tab ? `${projectId}/${kind}@${tab}` : `${projectId}/${kind}`;
/** The key of dropped changes, outside the range of the project's drafts. */
const discardedKey = (projectId: string, d: DiscardedDraft) => `discarded:${projectId}/${d.kind}@${d.at}`;
/** Every key that starts with `prefix`. */
const startingWith = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

/** How long a tab waits for another to finish taking over drafts, ms. */
const EXCLUSIVE_WAIT_MS = 5000;
/** The name of the lock a tab holds while it is open. */
const LOCK_PREFIX = "mobsimlab-tab:";

/** Purpose: an id for this tab (random, new on each load). */
function newTabId(): string {
  const c = typeof crypto === "undefined" ? undefined : crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** What this page needs of the browser's Web Locks. */
interface Locks {
  request<T>(name: string, cb: () => Promise<T>): Promise<T>;
  request<T>(name: string, opts: { signal?: AbortSignal }, cb: () => Promise<T>): Promise<T>;
  query(): Promise<{ held?: { name?: string }[] }>;
}
const locksOf = (): Locks | null => {
  const n = typeof navigator === "undefined" ? undefined : (navigator as { locks?: Locks });
  return n?.locks && typeof n.locks.request === "function" && typeof n.locks.query === "function"
    ? n.locks
    : null;
};

/**
 * Purpose: hold a lock named after this tab for as long as the page is open, so other tabs can tell it is open
 * (the browser lets go of it when the tab closes or crashes). Side effects: one Web Lock, never released.
 */
function holdTabLock(tab: string): void {
  locksOf()
    ?.request(LOCK_PREFIX + tab, () => new Promise<void>(() => undefined))
    .catch(() => undefined);
}

/** Purpose: the tabs that hold their lock now, or null when the browser has no Web Locks. */
async function openTabsByLocks(): Promise<Set<string> | null> {
  const locks = locksOf();
  if (!locks) return null;
  try {
    const { held = [] } = await locks.query();
    return new Set(
      held
        .map((l) => l.name ?? "")
        .filter((n) => n.startsWith(LOCK_PREFIX))
        .map((n) => n.slice(LOCK_PREFIX.length)),
    );
  } catch {
    return null;
  }
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error ?? new Error("IndexedDB request failed"));
  });

/** Purpose: wait until a write is on disk: a full disk aborts the transaction after the request itself went well. */
const done = (tx: IDBTransaction) =>
  new Promise<void>((ok, fail) => {
    tx.oncomplete = () => ok();
    tx.onabort = () => fail(tx.error ?? new Error("IndexedDB write aborted"));
    tx.onerror = () => fail(tx.error ?? new Error("IndexedDB write failed"));
  });

/** This page's tab id, shared by every draft store it opens. */
let thisTab: string | null = null;

/**
 * Purpose: drafts in the browser's IndexedDB (one record per project, drawing kind and tab), or null when the
 * browser has none (private windows in some browsers, tests). Errors are swallowed by the caller: a draft is a
 * safety net. Side effects: holds this tab's lock (holdTabLock).
 */
export function indexedDbDrafts(): DraftStore | null {
  const idb = typeof indexedDB === "undefined" ? null : indexedDB;
  if (!idb) return null;
  if (!thisTab) {
    thisTab = newTabId();
    holdTabLock(thisTab);
  }
  const tab = thisTab;
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((ok, fail) => {
      const r = idb.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error ?? new Error("IndexedDB did not open"));
    }));
  const read = async (range: IDBKeyRange) =>
    req((await open()).transaction(STORE, "readonly").objectStore(STORE).getAll(range));
  const write = async (change: (s: IDBObjectStore) => void) => {
    const tx = (await open()).transaction(STORE, "readwrite");
    const finished = done(tx);
    change(tx.objectStore(STORE));
    await finished;
  };
  return {
    tab,
    list: async (projectId) => (await read(startingWith(`${projectId}/`))) as LocalDraft[],
    put: (projectId, draft) => write((s) => s.put(draft, draftKey(projectId, draft.kind, draft.tab))),
    remove: (projectId, kind, t) => write((s) => s.delete(draftKey(projectId, kind, t))),
    openTabs: openTabsByLocks,
    discarded: async (projectId) => (await read(startingWith(`discarded:${projectId}/`))) as DiscardedDraft[],
    putDiscarded: (projectId, d) => write((s) => s.put(d, discardedKey(projectId, d))),
    removeDiscarded: (projectId, d) => write((s) => s.delete(discardedKey(projectId, d))),
    exclusive: async (projectId, fn) => {
      const locks = locksOf();
      if (!locks) return fn();
      // A tab whose storage hangs while it holds the lock must not keep every other tab from opening the project:
      // after 5 s of waiting, this tab goes on without the lock.
      const signal =
        typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(EXCLUSIVE_WAIT_MS) : undefined;
      try {
        return await locks.request(`mobsimlab-drafts:${projectId}`, { signal }, fn);
      } catch (err) {
        if (
          (err as { name?: string })?.name === "TimeoutError" ||
          (err as { name?: string })?.name === "AbortError"
        )
          return fn();
        throw err;
      }
    },
  };
}

/**
 * Purpose: drafts in memory, for tests. Inputs: this tab's id and the other tabs open (both changeable through
 * `tabs`).
 */
export function memoryDrafts(tab = "tab-1"): DraftStore & {
  all: Map<string, LocalDraft>;
  dropped: Map<string, DiscardedDraft>;
  /** The tabs open besides this one; null: the browser cannot tell. */
  others: Set<string> | null;
  /** When set, writes fail as on a full disk. */
  failWrites: boolean;
} {
  const all = new Map<string, LocalDraft>();
  const dropped = new Map<string, DiscardedDraft>();
  const m = {
    tab,
    all,
    dropped,
    others: new Set<string>() as Set<string> | null,
    failWrites: false,
    list: async (p: string) => [...all.entries()].filter(([k]) => k.startsWith(`${p}/`)).map(([, d]) => d),
    put: async (p: string, d: LocalDraft) => {
      if (m.failWrites) throw new Error("QuotaExceededError");
      all.set(draftKey(p, d.kind, d.tab), d);
    },
    remove: async (p: string, k: DrawingKind, t?: string) => void all.delete(draftKey(p, k, t)),
    openTabs: async () => (m.others ? new Set([tab, ...m.others]) : null),
    discarded: async (p: string) =>
      [...dropped.entries()].filter(([k]) => k.startsWith(`discarded:${p}/`)).map(([, d]) => d),
    putDiscarded: async (p: string, d: DiscardedDraft) => {
      if (m.failWrites) throw new Error("QuotaExceededError");
      dropped.set(discardedKey(p, d), d);
    },
    removeDiscarded: async (p: string, d: DiscardedDraft) => void dropped.delete(discardedKey(p, d)),
    exclusive: <T>(_p: string, fn: () => Promise<T>) => fn(),
  };
  return m;
}
