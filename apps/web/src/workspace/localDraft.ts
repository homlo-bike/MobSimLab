import type { DrawingKind } from "../projects/drawings";
import { timeoutSignal } from "../session/api";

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
  /** When they were dropped, or for an older draft of a closed tab when it was written, ms since the epoch. */
  at: number;
  /** When they were kept here, ms since the epoch, which the 7 days count from; absent: `at`. */
  keptAt?: number;
  /** An older draft a closed tab left behind a newer one, rather than changes dropped with Use theirs. */
  left?: boolean;
}

/**
 * Where unsaved drawings wait on this device until the server has them. Each tab keeps its own, so two tabs of one
 * project never write over or remove each other's.
 */
export interface DraftStore {
  /** This tab's id, which its drafts carry (the same after a reload of the tab). */
  readonly tab: string;
  /** Every draft of a project, of every tab. */
  list(projectId: string): Promise<LocalDraft[]>;
  /** Keep a draft under its kind and its tab (none: the drafts written before tabs kept theirs apart). */
  put(projectId: string, draft: LocalDraft): Promise<void>;
  remove(projectId: string, kind: DrawingKind, tab?: string): Promise<void>;
  /**
   * Purpose: mark this tab as having the project open, until the returned function is called, so other tabs leave
   * its drafts of the project alone meanwhile. Side effects: one Web Lock while the project is open.
   */
  enter(projectId: string): () => void;
  /**
   * The tabs that have the project open now, or null when the browser cannot tell (then every other tab's draft
   * counts as left).
   */
  openTabs(projectId: string): Promise<Set<string> | null>;
  /** The changes dropped with Use theirs, or left by closed tabs behind a newer draft (one per kind and time). */
  discarded(projectId: string): Promise<DiscardedDraft[]>;
  putDiscarded(projectId: string, d: DiscardedDraft): Promise<void>;
  removeDiscarded(projectId: string, d: DiscardedDraft): Promise<void>;
  /**
   * Purpose: run `fn` while no other tab runs it for the same project, so two tabs opening at once do not both take
   * over the same drafts. Runs it at once when the browser has no Web Locks, and without the lock once another tab
   * has held it for 5 s.
   */
  exclusive<T>(projectId: string, fn: () => Promise<T>): Promise<T>;
  /**
   * Purpose: take over what was kept for a project before drafts belonged to an account (userDrafts only). Nobody
   * can tell whose it was, so it is never saved by itself: it becomes dropped changes, to bring back by hand.
   */
  adoptUnowned?(projectId: string): Promise<void>;
}

/**
 * Purpose: the part of a draft store that belongs to one account, so on a shared computer nobody's unsaved changes
 * come back, or are saved, under the next person's name. Inputs: the device's store and the account's id. Output: a
 * store that keeps everything under the account and the project; the other accounts' drafts stay where they are
 * until their person signs in again.
 */
export function userDrafts(store: DraftStore, userId: string): DraftStore {
  const own = (projectId: string) => `${userId}:${projectId}`;
  return {
    get tab() {
      return store.tab;
    },
    list: (p) => store.list(own(p)),
    put: (p, d) => store.put(own(p), d),
    remove: (p, kind, tab) => store.remove(own(p), kind, tab),
    enter: (p) => store.enter(own(p)),
    openTabs: (p) => store.openTabs(own(p)),
    discarded: (p) => store.discarded(own(p)),
    putDiscarded: (p, d) => store.putDiscarded(own(p), d),
    removeDiscarded: (p, d) => store.removeDiscarded(own(p), d),
    exclusive: (p, fn) => store.exclusive(own(p), fn),
    adoptUnowned: (p) =>
      store.exclusive(p, async () => {
        const [drafts, dropped, open] = await Promise.all([
          store.list(p),
          store.discarded(p),
          store.openTabs(p),
        ]);
        const now = Date.now();
        for (const d of drafts) {
          // A tab still open on the version of the app before this one keeps its own.
          if (d.tab && d.tab !== store.tab && open?.has(d.tab)) continue;
          if (now - d.at <= DRAFT_MAX_AGE_MS)
            await store.putDiscarded(own(p), { kind: d.kind, doc: d.doc, at: d.at, keptAt: now, left: true });
          await store.remove(p, d.kind, d.tab);
        }
        for (const d of dropped) {
          await store.putDiscarded(own(p), d);
          await store.removeDiscarded(p, d);
        }
      }),
  };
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
const discardedKey = (projectId: string, d: DiscardedDraft) =>
  `discarded:${projectId}/${d.kind}@${d.at}${d.left ? "~left" : ""}`;
/** Every key that starts with `prefix`. */
const startingWith = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);

/** How long a reloaded tab waits for the page it replaced to let go of its tab id, ms. */
const RELOAD_WAIT_MS = 2000;
/** How long a tab waits for another to finish taking over drafts, ms. */
const EXCLUSIVE_WAIT_MS = 5000;
/** The name of the lock a tab holds while it is open. */
const LOCK_PREFIX = "mobsimlab-tab:";
/** The start of the name of the lock a tab holds while it has a project open: then the project id and `|`. */
const IN_PREFIX = "mobsimlab-in:";
/** Where a tab keeps its id across reloads (sessionStorage is per tab). */
const TAB_KEY = "mobsimlab-tab-id";

/** Purpose: a new random id for a tab. */
function newTabId(): string {
  const c = typeof crypto === "undefined" ? undefined : crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Purpose: the id this tab had before a reload, if the browser kept it. */
function storedTabId(): string | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(TAB_KEY);
  } catch {
    return null;
  }
}

/** Purpose: keep this tab's id for its next reload. Side effects: writes sessionStorage, errors swallowed. */
function storeTabId(tab: string): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(TAB_KEY, tab);
  } catch {
    // A tab that cannot keep its id gets a new one on reload; its drafts are then taken over as a closed tab's.
  }
}

/** What this page needs of the browser's Web Locks. */
interface Locks {
  request<T>(name: string, cb: () => Promise<T>): Promise<T>;
  request<T>(name: string, opts: { signal?: AbortSignal }, cb: () => Promise<T>): Promise<T>;
  request<T>(name: string, opts: { ifAvailable: true }, cb: (lock: unknown) => Promise<T>): Promise<T>;
  query(): Promise<{ held?: { name?: string }[]; pending?: { name?: string }[] }>;
}
const locksOf = (): Locks | null => {
  const n = typeof navigator === "undefined" ? undefined : (navigator as { locks?: Locks });
  return n?.locks && typeof n.locks.request === "function" && typeof n.locks.query === "function"
    ? n.locks
    : null;
};

/**
 * Purpose: hold a lock named after this tab for as long as the page is open (the browser lets go of it when the
 * tab closes or crashes). A duplicated tab starts with its original's id: the lock is then taken, so it takes a new
 * id. Output: resolves once this tab's id is settled. Side effects: one Web Lock, never released; may change
 * `thisTab` and sessionStorage.
 */
function holdTabLock(): Promise<void> {
  const locks = locksOf();
  const tab = thisTab;
  if (!locks || !tab) return Promise.resolve();
  return new Promise<void>((settled) => {
    const hold = async () => {
      settled();
      await new Promise<void>(() => undefined);
    };
    locks
      .request(LOCK_PREFIX + tab, { ifAvailable: true }, async (lock) => {
        if (lock) return hold();
        // Taken: either the page this one reloaded has not let go of it yet, or this is a duplicated tab whose
        // original is still open. Wait a moment for the first; past that, it is a copy and takes an id of its own.
        locks.request(LOCK_PREFIX + tab, { signal: timeoutSignal(RELOAD_WAIT_MS) }, hold).catch(() => {
          thisTab = newTabId();
          storeTabId(thisTab);
          void holdTabLock().then(settled);
        });
      })
      .catch(() => settled());
  });
}

/** Purpose: the tabs that have a project open now, or null when the browser has no Web Locks. */
async function openTabsByLocks(projectId: string): Promise<Set<string> | null> {
  const locks = locksOf();
  if (!locks) return null;
  const prefix = `${IN_PREFIX}${projectId}|`;
  try {
    const { held = [], pending = [] } = await locks.query();
    // A tab still waiting for its lock is opening the project too.
    return new Set(
      [...held, ...pending]
        .map((l) => l.name ?? "")
        .filter((n) => n.startsWith(prefix))
        .map((n) => n.slice(prefix.length)),
    );
  } catch {
    return null;
  }
}

/** Purpose: hold the lock saying this tab has the project open, until the returned function is called. */
function enterByLocks(projectId: string): () => void {
  const locks = locksOf();
  if (!locks) return () => undefined;
  let leave = () => undefined as void;
  const left = new Promise<void>((ok) => (leave = ok));
  // Once the tab's id is settled, which a duplicated tab changes.
  void tabReady.then(() =>
    locks.request(`${IN_PREFIX}${projectId}|${thisTab ?? ""}`, () => left).catch(() => undefined),
  );
  return () => leave();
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
/** Resolves once this page's tab id is settled (a duplicated tab takes a new one). */
let tabReady: Promise<void> = Promise.resolve();

/**
 * Purpose: drafts in the browser's IndexedDB (one record per project, drawing kind and tab), or null when the
 * browser has none (private windows in some browsers, tests). Errors are swallowed by the caller: a draft is a
 * safety net. Side effects: holds this tab's lock (holdTabLock).
 */
export function indexedDbDrafts(): DraftStore | null {
  const idb = typeof indexedDB === "undefined" ? null : indexedDB;
  if (!idb) return null;
  if (!thisTab) {
    thisTab = storedTabId() ?? newTabId();
    storeTabId(thisTab);
    tabReady = holdTabLock();
  }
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
    get tab() {
      return thisTab ?? "";
    },
    list: async (projectId) => (await read(startingWith(`${projectId}/`))) as LocalDraft[],
    put: (projectId, draft) => write((s) => s.put(draft, draftKey(projectId, draft.kind, draft.tab))),
    remove: (projectId, kind, t) => write((s) => s.delete(draftKey(projectId, kind, t))),
    enter: enterByLocks,
    openTabs: openTabsByLocks,
    discarded: async (projectId) => (await read(startingWith(`discarded:${projectId}/`))) as DiscardedDraft[],
    putDiscarded: (projectId, d) => write((s) => s.put(d, discardedKey(projectId, d))),
    removeDiscarded: (projectId, d) => write((s) => s.delete(discardedKey(projectId, d))),
    exclusive: async (projectId, fn) => {
      await tabReady;
      const locks = locksOf();
      if (!locks) return fn();
      // A tab whose storage hangs while it holds the lock must not keep every other tab from opening the project:
      // after 5 s of waiting, this tab goes on without the lock.
      const signal = timeoutSignal(EXCLUSIVE_WAIT_MS);
      let started = false;
      try {
        return await locks.request(`mobsimlab-drafts:${projectId}`, { signal }, () => {
          started = true;
          return fn();
        });
      } catch (err) {
        // Only the wait timing out runs `fn` without the lock: never once `fn` has run, whatever it threw.
        if (!started && signal?.aborted) return fn();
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
  /** The tabs that have the project open besides this one; null: the browser cannot tell. */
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
    enter: () => () => undefined,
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
