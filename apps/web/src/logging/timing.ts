import { getLogger } from "./logger";

/**
 * Always-on timing of the web app (performance plan, Step 0): how long each click and key press takes to show,
 * each freeze of the page, each request and each engine call, so any wait can be traced to its cause.
 * - Every interaction (Event Timing), freeze (Long Animation Frames), request and engine call is counted in a
 *   per-minute summary, sent to the API as one INFO line of module "timing" (stored in the database log).
 * - Anything over its limit is a WARN line at once: a click that took over {@link SLOW_INTERACTION_MS} to show, a
 *   freeze over {@link LONG_FRAME_MS} (with the scripts that ran), a request over {@link SLOW_REQUEST_MS} (with
 *   the server's request ID, so the server's line of the same request is found), an engine call over
 *   {@link SLOW_ENGINE_MS}.
 * Nothing here holds up the page: the observers are passive and the work is a few additions per event.
 */

/** A click or key press that takes at least this long until the page shows its result is a WARN line (ms). */
export const SLOW_INTERACTION_MS = 200;
/** A frame the page could not draw for at least this long (a freeze) is a WARN line (ms). */
export const LONG_FRAME_MS = 200;
/** A request answered after at least this long is a WARN line (ms). */
export const SLOW_REQUEST_MS = 1_000;
/** An engine call (in a background worker or on the server) taking at least this long is a WARN line (ms). */
export const SLOW_ENGINE_MS = 1_000;
/** How often the summary is sent (ms). */
export const SUMMARY_EVERY_MS = 60_000;
/** Most entries in one summary; the rest are counted together. */
const SUMMARY_KEYS = 40;
/** Most WARN lines a minute, so a page that freezes over and over does not flood the log. */
const WARNINGS_PER_MINUTE = 20;

const log = getLogger("timing");

/** Times of one kind of event within the current minute. */
interface Stats {
  count: number;
  slow: number;
  times: number[];
}

const stats = new Map<string, Stats>();
let warnings = 0;
let dropped = 0;

/**
 * Purpose: count one timed event in the summary. Inputs: its key ("click button", "GET /api/projects/:id",
 * "engine rail.build"), how long it took and whether it was over its limit (ms). Side effects: kept until the
 * next summary.
 */
export function recordTime(key: string, ms: number, slow: boolean): void {
  let s = stats.get(key);
  if (!s) stats.set(key, (s = { count: 0, slow: 0, times: [] }));
  s.count += 1;
  if (slow) s.slow += 1;
  s.times.push(ms);
}

/** Purpose: a WARN line, at most {@link WARNINGS_PER_MINUTE} a minute; the rest are counted in the summary. */
function warn(context: Record<string, unknown>, message: string): void {
  if (warnings >= WARNINGS_PER_MINUTE) {
    dropped += 1;
    return;
  }
  warnings += 1;
  log.warn({ ...context, where: where() }, message);
}

/** One key in a summary. */
export interface TimeSummary {
  key: string;
  count: number;
  slow: number;
  p50Ms: number;
  p90Ms: number;
  maxMs: number;
  totalMs: number;
}

/**
 * Purpose: the times since the last summary, the keys with the most total time first, and start over.
 * Output: the rows (at most {@link SUMMARY_KEYS}) and how many keys were left out.
 */
export function takeTimeSummary(): { times: TimeSummary[]; otherKeys: number } {
  const rows: TimeSummary[] = [];
  for (const [key, s] of stats) {
    const sorted = s.times.sort((a, b) => a - b);
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
    rows.push({
      key,
      count: s.count,
      slow: s.slow,
      p50Ms: Math.round(q(0.5)),
      p90Ms: Math.round(q(0.9)),
      maxMs: Math.round(sorted[sorted.length - 1] ?? 0),
      totalMs: Math.round(sorted.reduce((a, b) => a + b, 0)),
    });
  }
  stats.clear();
  rows.sort((a, b) => b.totalMs - a.totalMs);
  return { times: rows.slice(0, SUMMARY_KEYS), otherKeys: Math.max(0, rows.length - SUMMARY_KEYS) };
}

/** Purpose: send the summary of the last minute as one INFO line, if anything was timed. */
export function writeTimeSummary(): void {
  const { times, otherKeys } = takeTimeSummary();
  const skipped = dropped;
  warnings = 0;
  dropped = 0;
  if (!times.length) return;
  const slow = times.reduce((a, t) => a + t.slow, 0);
  log.info(
    { times, otherKeys, ...(skipped ? { warningsLeftOut: skipped } : {}), where: where() },
    `times of the last minute: ${times.length} kinds, ${slow} over their limit`,
  );
}

/** Purpose: where the person is, for a line: the page's path and its tab, without query or IDs. */
function where(): string {
  if (typeof location === "undefined") return "";
  return routeOf(location.pathname) + (location.hash ? location.hash.replace(/[0-9a-f-]{20,}/gi, ":id") : "");
}

/**
 * Purpose: a path with IDs and numbers replaced, so requests of one route add up together (as the API does).
 * Inputs: a path or URL. Output: e.g. "/api/projects/:id/drawings/railway".
 */
export function routeOf(path: string): string {
  const p = path.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0]!;
  return p
    .split("/")
    .map((s) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ||
      /^\d+$/.test(s) ||
      /^[0-9a-f]{24,}$/i.test(s) ||
      /^[A-Za-z0-9_-]{20,}$/.test(s)
        ? ":id"
        : s,
    )
    .join("/");
}

/** Purpose: a short, name-free label of the element a person clicked or typed in, for a line. */
export function targetLabel(t: EventTarget | null | undefined): string {
  const el = t as Element | null | undefined;
  if (!el || typeof el.tagName !== "string") return "page";
  const tag = el.tagName.toLowerCase();
  const own =
    el.getAttribute("data-testid") ??
    el.getAttribute("aria-label") ??
    el.getAttribute("title") ??
    (el.id || null);
  const btn = own ? null : el.closest("button,[role=button],a,[data-testid]");
  const label =
    own ??
    btn?.getAttribute("data-testid") ??
    btn?.getAttribute("aria-label") ??
    btn?.getAttribute("title") ??
    (btn && tag !== "canvas" ? (btn.textContent ?? "").trim() : "");
  return `${tag}${label ? ` "${label.slice(0, 40)}"` : ""}`;
}

/**
 * Purpose: time an engine call (in a background worker or on the server) and count it.
 * Inputs: the engine and the call's name, and the call's promise. Output: the same promise.
 */
export function timeEngine<T>(engine: string, method: string, call: Promise<T>): Promise<T> {
  const start = performance.now();
  const done = (failed: boolean) => {
    const ms = performance.now() - start;
    const slow = ms >= SLOW_ENGINE_MS;
    recordTime(`engine ${engine}.${method}`, ms, slow);
    if (slow)
      warn(
        { engine, method, durationMs: Math.round(ms), failed },
        `slow engine call: ${engine}.${method} ${Math.round(ms)} ms`,
      );
  };
  call.then(
    () => done(false),
    () => done(true),
  );
  return call;
}

/** The part of a Long Animation Frame entry read here (Chrome 123 and later). */
interface FrameEntry extends PerformanceEntry {
  blockingDuration?: number;
  scripts?: {
    duration: number;
    invoker?: string;
    sourceURL?: string;
    sourceFunctionName?: string;
    sourceCharPosition?: number;
  }[];
}

/** The part of an Event Timing entry read here. */
interface InteractionEntry extends PerformanceEntry {
  interactionId?: number;
  processingStart: number;
  processingEnd: number;
  target?: Node | null;
}

let started = false;
/** Interactions counted lately. */
const seen = new Set<number>();

/**
 * Purpose: start timing the page: interactions, freezes and requests, and the per-minute summary. Call once at
 * start-up. Inputs: the window. Side effects: wraps `fetch` (only to time it) and adds performance observers;
 * does nothing where the browser lacks them.
 */
export function startTiming(target: Window = window): void {
  if (started) return;
  started = true;
  observe(
    "event",
    (e) => {
      const entry = e as InteractionEntry;
      // One click is several events (pointerdown, pointerup, click) of the same interaction: counted once.
      if (!entry.interactionId || seen.has(entry.interactionId)) return;
      seen.add(entry.interactionId);
      if (seen.size > 200) seen.delete(seen.values().next().value!);
      const ms = entry.duration;
      const what = `${entry.name} ${targetLabel(entry.target)}`;
      const slow = ms >= SLOW_INTERACTION_MS;
      recordTime(`input ${entry.name}`, ms, slow);
      if (slow)
        warn(
          {
            event: entry.name,
            target: targetLabel(entry.target),
            durationMs: Math.round(ms),
            waitBeforeMs: Math.round(entry.processingStart - entry.startTime),
            handlerMs: Math.round(entry.processingEnd - entry.processingStart),
            paintAfterMs: Math.round(entry.startTime + ms - entry.processingEnd),
          },
          `slow response to ${what}: ${Math.round(ms)} ms`,
        );
    },
    { durationThreshold: 16 },
  );
  observe("long-animation-frame", (e) => {
    const frame = e as FrameEntry;
    const ms = frame.duration;
    const slow = ms >= LONG_FRAME_MS;
    recordTime("freeze", ms, slow);
    if (!slow) return;
    const scripts = (frame.scripts ?? [])
      .slice()
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 5)
      .map((s) => ({
        ms: Math.round(s.duration),
        fn: s.sourceFunctionName || undefined,
        src: s.sourceURL ? `${routeOf(s.sourceURL)}:${s.sourceCharPosition ?? 0}` : undefined,
        by: s.invoker?.slice(0, 80),
      }));
    warn(
      { durationMs: Math.round(ms), blockingMs: Math.round(frame.blockingDuration ?? 0), scripts },
      `the page froze for ${Math.round(ms)} ms`,
    );
  });
  timeFetch(target);
  // The page's load: from the address being typed to the page being ready to use.
  target.addEventListener("load", () => {
    setTimeout(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      if (nav)
        recordTime("page load", nav.loadEventEnd - nav.startTime, nav.loadEventEnd - nav.startTime >= 3_000);
    }, 0);
  });
  setInterval(writeTimeSummary, SUMMARY_EVERY_MS);
  target.addEventListener("pagehide", writeTimeSummary);
}

function observe(type: string, f: (e: PerformanceEntry) => void, extra: Record<string, unknown> = {}): void {
  if (typeof PerformanceObserver === "undefined") return;
  if (!(PerformanceObserver.supportedEntryTypes ?? []).includes(type)) return;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) f(e);
    }).observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
  } catch {
    // An observer the browser refuses is no reason to stop the page.
  }
}

/** Paths not timed: the log's own sending, which would time itself. */
const NOT_TIMED = ["/api/logs"];

/**
 * Purpose: wrap the window's `fetch` so every request to the API is timed until its answer arrives (headers),
 * with the server's request ID on slow ones. Inputs: the window. Side effects: replaces `window.fetch`.
 */
export function timeFetch(target: Pick<Window, "fetch">): void {
  const base = target.fetch.bind(target);
  target.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = routeOf(url);
    if (!path.startsWith("/api/") || NOT_TIMED.some((p) => path.startsWith(p))) return base(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const key = `${method} ${path}`;
    const start = performance.now();
    try {
      const res = await base(input, init);
      const ms = performance.now() - start;
      const slow = ms >= SLOW_REQUEST_MS;
      recordTime(key, ms, slow);
      if (slow)
        warn(
          {
            method,
            path,
            status: res.status,
            durationMs: Math.round(ms),
            serverRequestId: res.headers.get("X-Request-Id") ?? undefined,
          },
          `slow request: ${key} ${res.status} ${Math.round(ms)} ms`,
        );
      return res;
    } catch (e) {
      const ms = performance.now() - start;
      recordTime(key, ms, true);
      // An aborted request (the page no longer needs it) is no failure.
      if (!(e instanceof DOMException && e.name === "AbortError"))
        warn(
          { method, path, durationMs: Math.round(ms), error: e instanceof Error ? e.message : String(e) },
          `request failed: ${key}`,
        );
      throw e;
    }
  };
}
