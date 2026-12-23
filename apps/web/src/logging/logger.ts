// The browser build, named directly so the tests (which run under Node) use it too.
import pino from "pino/browser.js";
import type { LogEvent } from "pino";
import { redact } from "@shared/redact";

/**
 * Browser logs (ADR-0022, FR-LOG-02, 03 §6): Pino's browser build. Entries of INFO and above are kept in a buffer
 * and sent to `POST /api/logs` every 10 seconds, or at once on ERROR and CRITICAL, while someone is signed in.
 * The API stores them like its own logs, with `origin` frontend. Fields are redacted here and again by the API.
 */

/** Levels, as the API names them. Pino's `fatal` is CRITICAL. */
export type WebLogLevel = "trace" | "debug" | "info" | "warn" | "error" | "critical";

/** One entry as `POST /api/logs` takes it (apps/api/src/logging/logs.controller.ts). */
export interface WebLogEntry {
  level: WebLogLevel;
  message: string;
  time: number;
  module?: string;
  projectId?: string;
  context?: Record<string, unknown>;
}

/** Milliseconds between sends. */
export const FLUSH_MS = 10_000;

/** Most entries in one request (the API's limit). */
const BATCH = 50;

/**
 * Most bytes in one request: under the API's 100 kB body limit for /api/logs, and under the 64 KiB a browser lets
 * a keepalive request carry. One entry is at most about 25 kB (its message and context are cut to length).
 */
const MAX_BATCH_BYTES = 60_000;

/** Most entries held; older ones are dropped first. */
const MAX_BUFFER = 500;

/** Limits of the API's schema. */
const MAX_MESSAGE = 2000;
const MAX_CONTEXT = 4000;

let csrfToken: string | null = null;
let buffer: WebLogEntry[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Purpose: an entry for the API from a Pino log event. Strings become the message, objects the context;
 * `module` and `projectId` come from child logger bindings.
 */
export function toEntry(label: string, ev: LogEvent): WebLogEntry {
  const level: WebLogLevel = label === "fatal" ? "critical" : (label as WebLogLevel);
  const fields: Record<string, unknown> = {};
  for (const b of ev.bindings) Object.assign(fields, b);
  const words: string[] = [];
  for (const m of ev.messages) {
    if (m instanceof Error) fields.error = m;
    else if (m !== null && typeof m === "object") Object.assign(fields, m);
    else if (m !== undefined) words.push(String(m));
  }
  // Errors keep a short stack, so they fit the API's context limit.
  for (const [k, v] of Object.entries(fields)) {
    if (v instanceof Error)
      fields[k] = { name: v.name, message: v.message, stack: (v.stack ?? "").slice(0, 1500) };
  }
  const { module, projectId, ...rest } = fields;
  let context = Object.keys(rest).length ? (redact(rest) as Record<string, unknown>) : undefined;
  // Warnings and errors say what screen they came from: a crash on a phone could not be told from one on a
  // desktop in the logs (phone crash, 23 Dec 2026). The API adds the browser's user agent.
  if (level === "warn" || level === "error" || level === "critical")
    context = { ...context, device: device() };
  if (context && JSON.stringify(context).length > MAX_CONTEXT)
    context = { truncated: true, device: device() };
  return {
    level,
    message: String(redact(words.join(" "))).slice(0, MAX_MESSAGE),
    time: ev.ts,
    module: typeof module === "string" ? module.slice(0, 100) : undefined,
    projectId: typeof projectId === "string" ? projectId : undefined,
    context,
  };
}

/**
 * Purpose: the screen the page runs on, for warnings and errors: viewport in CSS pixels, pixel ratio, whether it
 * is touched, and the device's memory in GB where the browser tells it (Chrome; Safari does not).
 */
export function device(): Record<string, unknown> {
  if (typeof window === "undefined") return {};
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    pixelRatio: window.devicePixelRatio,
    touch: nav.maxTouchPoints > 0,
    ...(nav.deviceMemory ? { memoryGB: nav.deviceMemory } : {}),
  };
}

/** Purpose: add an entry to the buffer and plan the next send. */
function enqueue(entry: WebLogEntry): void {
  if (!csrfToken) return;
  buffer.push(entry);
  if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER);
  if (entry.level === "error" || entry.level === "critical") void flushLogs();
  else timer ??= setTimeout(() => void flushLogs(), FLUSH_MS);
}

/**
 * Purpose: send the buffered entries now. Never throws: entries that cannot be sent are dropped, and a failure
 * is not logged (that would only fill the buffer again).
 */
export async function flushLogs(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  const token = csrfToken;
  const entries = buffer.splice(0);
  if (!token) return;
  for (const batch of batches(entries)) {
    try {
      await fetch("/api/logs", {
        method: "POST",
        credentials: "same-origin",
        // keepalive lets the last batch go out while the page closes.
        keepalive: true,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
        body: JSON.stringify({ entries: batch }),
      });
    } catch {
      // Offline or the API is away: drop these entries.
    }
  }
}

/**
 * Purpose: split entries into requests of at most BATCH entries and MAX_BATCH_BYTES bytes, in order. A burst of
 * long warnings sent as one request of 50 went over the API's limit and was lost (413).
 */
function batches(entries: WebLogEntry[]): WebLogEntry[][] {
  const out: WebLogEntry[][] = [];
  const enc = new TextEncoder();
  let cur: WebLogEntry[] = [];
  // `{"entries":[` and `]}` round the entries, and a comma between each.
  let bytes = 14;
  for (const e of entries) {
    const size = enc.encode(JSON.stringify(e)).length + 1;
    if (cur.length && (cur.length >= BATCH || bytes + size > MAX_BATCH_BYTES)) {
      out.push(cur);
      cur = [];
      bytes = 14;
    }
    cur.push(e);
    bytes += size;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Purpose: tell the logger who is signed in. With a CSRF token, entries are sent; without one (signed out),
 * nothing is sent and waiting entries are dropped.
 */
export function setLogSession(token: string | null): void {
  csrfToken = token;
  if (token) notePageStart();
  if (!token) {
    buffer = [];
    if (timer) clearTimeout(timer);
    timer = null;
  }
}

/** Levels, least severe first. */
export const WEB_LOG_LEVELS: readonly WebLogLevel[] = ["trace", "debug", "info", "warn", "error", "critical"];

/** Entries below this level are kept in the browser (the message console) and not sent to the API. */
const SENT_FROM = WEB_LOG_LEVELS.indexOf("info");

/** Whoever follows the entries as they are written (the message console). */
const listeners = new Set<(entry: WebLogEntry) => void>();

/** Purpose: hand an entry to the console and, from INFO on, to the API. */
function written(label: string, ev: LogEvent): void {
  // Pino hands every entry from the transmit level on, whatever the logger's level: those below it are dropped.
  if (
    WEB_LOG_LEVELS.indexOf(label === "fatal" ? "critical" : (label as WebLogLevel)) <
    WEB_LOG_LEVELS.indexOf(webLogLevel())
  )
    return;
  const entry = toEntry(label, ev);
  for (const f of listeners) {
    try {
      f(entry);
    } catch {
      // A listener that fails must not stop the logging.
    }
  }
  if (WEB_LOG_LEVELS.indexOf(entry.level) >= SENT_FROM) enqueue(entry);
}

const base = pino({
  level: "info",
  browser: {
    asObject: true,
    transmit: { level: "trace", send: written },
  },
});

/**
 * Purpose: set the lowest level the web app writes (App settings → Message console). Entries below INFO are
 * only shown in the console; the API still takes INFO and above.
 */
export function setWebLogLevel(level: WebLogLevel): void {
  base.level = level === "critical" ? "fatal" : level;
}

/** Purpose: the lowest level the web app writes now. */
export function webLogLevel(): WebLogLevel {
  return base.level === "fatal" ? "critical" : (base.level as WebLogLevel);
}

/**
 * Purpose: follow the entries the web app writes at its level, as they are written.
 * Output: a function that stops following.
 */
export function onWebLog(listener: (entry: WebLogEntry) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A logger with the MobSimLab level names. */
export interface WebLogger {
  trace(...args: unknown[]): void;
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  critical(...args: unknown[]): void;
}

/**
 * Purpose: a logger for one part of the web app.
 * Inputs: module name (and optionally the open project). Output: the logger.
 */
export function getLogger(module: string, projectId?: string): WebLogger {
  const bindings = projectId ? { module, projectId } : { module };
  // A child is made for each entry, so it writes at the level set now (setWebLogLevel), not the level it had
  // when it was made.
  const call =
    (level: "trace" | "debug" | "info" | "warn" | "error" | "fatal") =>
    (...args: unknown[]) => {
      const l = base.child(bindings);
      (l[level] as (...a: unknown[]) => void).apply(l, args);
    };
  return {
    trace: call("trace"),
    debug: call("debug"),
    info: call("info"),
    warn: call("warn"),
    error: call("error"),
    critical: call("fatal"),
  };
}

/**
 * Purpose: log errors nothing else caught (uncaught exceptions and unhandled promise rejections) as ERROR, and
 * send what is waiting when the page is hidden or closed. Call once at start-up.
 */
export function logUncaughtErrors(target: Window = window): void {
  const log = getLogger("web");
  target.addEventListener("error", (e: ErrorEvent) => {
    log.error(
      { error: e.error ?? undefined, source: e.filename, line: e.lineno },
      e.message || "uncaught error",
    );
  });
  target.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const reason: unknown = e.reason;
    log.error({ error: reason instanceof Error ? reason : String(reason) }, "unhandled promise rejection");
  });
  target.addEventListener("pagehide", () => void flushLogs());
}

/** Where the tab keeps the page that is open, until the page closes. */
const OPEN_PAGE_KEY = "mobsimlab.openPage";
let pageWatched = false;

/**
 * Purpose: say when the page before this one in the same tab ended without closing: the tab crashed (a phone
 * out of memory reloads it) or the browser discarded it in the background. Neither leaves a log of its own, so
 * a crash on a phone was not to be found in the logs (23 Dec 2026). Runs once, when someone is signed in.
 * Side effects: keeps the open page in sessionStorage, removed when the page closes; may log a warning.
 */
function notePageStart(): void {
  if (pageWatched || typeof window === "undefined") return;
  pageWatched = true;
  let store: Storage;
  try {
    store = window.sessionStorage;
  } catch {
    return; // Storage blocked: nothing to compare with.
  }
  const mark = () => {
    try {
      store.setItem(OPEN_PAGE_KEY, JSON.stringify({ path: location.pathname, since: Date.now() }));
    } catch {
      // Storage full or blocked.
    }
  };
  try {
    const before = store.getItem(OPEN_PAGE_KEY);
    if (before) {
      const b = JSON.parse(before) as { path?: unknown; since?: unknown };
      getLogger("page").warn(
        {
          previousPath: typeof b.path === "string" ? b.path.slice(0, 200) : null,
          previousOpenedAt: typeof b.since === "number" ? new Date(b.since).toISOString() : null,
        },
        "the page before this one in this tab ended without closing (a crash, the browser discarded it, or the tab was duplicated)",
      );
    }
  } catch {
    // Not readable: start afresh.
  }
  mark();
  window.addEventListener("pagehide", () => {
    try {
      store.removeItem(OPEN_PAGE_KEY);
    } catch {
      // Blocked.
    }
  });
  // Back from the back-forward cache: open again.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) mark();
  });
}
