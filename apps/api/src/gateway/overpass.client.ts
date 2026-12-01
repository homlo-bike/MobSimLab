import { z } from "zod";
import { currentLogContext } from "../logging/context";
import { USER_AGENT } from "./user-agent";

/**
 * Overpass API client: the first provider of the outbound gateway (ADR-0017).
 * Rules from 06-gis §2.3: configurable HTTPS endpoint, identifying User-Agent, one request at a
 * time with a minimum interval (a query backing off before a retry lets the others go first), retries with backoff and jitter on 429/502/503/504 and timeouts,
 * a timeout and a response size limit. Read-only queries only.
 * Private-range blocking, per-provider health and the admin UI arrive with the full gateway module.
 */

export const DEFAULT_OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const RETRY_STATUS = new Set([429, 502, 503, 504]);

/** Settings, with defaults for production. */
export interface OverpassOptions {
  endpoint: string;
  timeoutMs: number;
  maxBytes: number;
  minIntervalMs: number;
  backoffMs: number[];
  /** Retry a query that timed out. Imports turn this off and split the area instead. */
  retryTimeouts: boolean;
  /**
   * Longest one query may take with its retries and its wait for a turn, ms (none when absent). A tool waiting
   * for a map tile is answered within it, before a reverse proxy gives up on the request.
   */
  deadlineMs?: number;
  /**
   * How long a server that ran a request into the deadline is not asked again, ms (default one minute); twice as
   * long each time in a row, up to a quarter of an hour. After it, one request tries the server.
   */
  slowForMs?: number;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

/** Error with an HTTP status the API can pass on (502 upstream failure, 504 timeout). */
export class OverpassError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Purpose: read the endpoint from `MOBSIMLAB_OVERPASS_URL`; only https URLs are accepted. */
export function overpassEndpoint(env: NodeJS.ProcessEnv = process.env): string {
  const v = env.MOBSIMLAB_OVERPASS_URL;
  if (!v) return DEFAULT_OVERPASS_URL;
  return z.url({ protocol: /^https$/ }).parse(v);
}

/**
 * Longest a request a person waits for (a map tile, the areas round a point, the country of a point) waits for
 * Overpass, ms: well under the 90 s after which a reverse proxy gives up, so the tools say OpenStreetMap is slow
 * instead of waiting for minutes (GIS showed "Loading streets…").
 */
export const INTERACTIVE_DEADLINE_MS = 40_000;

/** Codes of a connection that could not be made at all (refused, no route, no such host). */
const UNREACHABLE = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"]);

/** How long a server that could not be reached is not asked again, ms. */
const UNREACHABLE_FOR_MS = 60_000;

/** Longest a server that keeps running requests into the deadline is not asked again, ms. */
const SLOW_FOR_MAX_MS = 15 * 60_000;

/** Purpose: the error code of a failed connection, from fetch's error or its causes. */
function connectionCode(e: unknown): string | null {
  for (let c: unknown = e, depth = 0; c && depth < 4; depth++) {
    const o = c as { code?: unknown; errors?: unknown[]; cause?: unknown };
    if (typeof o.code === "string" && UNREACHABLE.has(o.code)) return o.code;
    for (const x of o.errors ?? []) {
      const code = (x as { code?: unknown })?.code;
      if (typeof code === "string" && UNREACHABLE.has(code)) return code;
    }
    c = o.cause;
  }
  return null;
}

export class OverpassClient {
  private readonly o: OverpassOptions;
  /** The requests waiting for their turn, per person ("" for work outside a person's request). */
  private readonly lines = new Map<string, (() => Promise<void>)[]>();
  private serving = false;
  private last = 0;
  /** Until when the server is taken as unreachable (it refused the connection), and why. */
  private down: { until: number; code: string } | null = null;
  /** Until when the server is taken as too slow: a request ran into the deadline without any answer meanwhile. */
  private slowUntil = 0;
  /** When the server last answered a request. */
  private lastAnswer = 0;
  /** How many times in a row the server ran a request into the deadline without answering anything. */
  private slowStreak = 0;
  /** Whether one request is trying a server that was too slow last time. */
  private probing = false;

  constructor(options: Partial<OverpassOptions> = {}) {
    this.o = {
      endpoint: overpassEndpoint(),
      timeoutMs: 90_000,
      maxBytes: 64 * 1024 * 1024,
      minIntervalMs: 1_000,
      backoffMs: [2_000, 4_000, 8_000],
      retryTimeouts: true,
      fetchImpl: (...a) => fetch(...a),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...options,
    };
  }

  /**
   * Purpose: run one Overpass QL query.
   * Output: the response body. Throws OverpassError after the last retry.
   * Side effects: one outbound HTTPS request at a time, spaced by `minIntervalMs`. A query waiting to retry
   * gives up its turn while it backs off, so the next queries are not held up behind it. An aborted `signal`
   * stops the request under way and any retry (an import cancelled by the planner).
   */
  async run(query: string, signal?: AbortSignal): Promise<string> {
    if (!this.o.deadlineMs) return this.attempts(query, signal);
    const seconds = Math.round(this.o.deadlineMs / 1000);
    // A server that just let a request wait through the whole deadline is not asked again for every tile: each
    // would hold its connection for the deadline again (a railway's street tiles each answered 503 after 40 s).
    if (Date.now() < this.slowUntil)
      throw new OverpassError(
        `OpenStreetMap's Overpass service did not answer within ${seconds} s a moment ago, so it is not ` +
          `asked again for ${Math.max(1, Math.ceil((this.slowUntil - Date.now()) / 1000))} s. Try again ` +
          "later, or import the area's OpenStreetMap data into the project (Map data) so it is read from there.",
        503,
      );
    // After the pause one request tries the server; the others are answered at once until it is back. Without
    // this, every pause ended with a whole screen of tiles waiting through the deadline again (Syria test, bug 15).
    const probe = this.slowStreak > 0;
    if (probe && this.probing)
      throw new OverpassError(
        `OpenStreetMap's Overpass service did not answer within ${seconds} s a moment ago and is being tried ` +
          "again now. Try again later, or import the area's OpenStreetMap data into the project (Map data) so " +
          "it is read from there.",
        503,
      );
    if (probe) this.probing = true;
    const started = Date.now();
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), this.o.deadlineMs);
    try {
      const body = await this.attempts(query, signal ? AbortSignal.any([signal, late.signal]) : late.signal);
      this.slowStreak = 0;
      return body;
    } catch (e) {
      // Past the deadline: OpenStreetMap is too slow now; the caller is told at once, not asked to retry.
      if (late.signal.aborted && !signal?.aborted) {
        // No answer to anything since this request began: the server is slow, not just this request's turn late.
        // Each time in a row, the pause before the next try is twice as long, up to a quarter of an hour.
        if (this.lastAnswer < started) {
          const pause = (this.o.slowForMs ?? UNREACHABLE_FOR_MS) * 2 ** Math.min(this.slowStreak, 4);
          this.slowStreak++;
          this.slowUntil = Date.now() + Math.min(pause, SLOW_FOR_MAX_MS);
        }
        throw new OverpassError(
          `OpenStreetMap's Overpass service did not answer within ${seconds} s. ` +
            "It is busy or slow right now: try again later, or import the area's OpenStreetMap data into the " +
            "project (Map data) so it is read from there.",
          503,
        );
      }
      throw e;
    } finally {
      clearTimeout(timer);
      if (probe) this.probing = false;
    }
  }

  /**
   * Purpose: run `f` when no other request is under way, at least `minIntervalMs` after the last one. People
   * are served in turn: each time, the next request is taken from the person (or the background work) who has
   * waited longest since their last one, so one person's many map tiles do not hold up everyone else's.
   */
  private inTurn<T>(f: () => Promise<T>): Promise<T> {
    const who = currentLogContext()?.userId ?? "";
    return new Promise<T>((resolve, reject) => {
      const line = this.lines.get(who) ?? [];
      line.push(() => Promise.resolve().then(f).then(resolve, reject));
      this.lines.set(who, line);
      void this.serve();
    });
  }

  /** Purpose: work through the waiting requests one at a time, a request per person in turn. */
  private async serve(): Promise<void> {
    if (this.serving) return;
    this.serving = true;
    try {
      for (;;) {
        const first = this.lines.entries().next().value;
        if (!first) return;
        const [who, line] = first;
        const request = line.shift()!;
        // The person goes to the back of the round.
        this.lines.delete(who);
        if (line.length) this.lines.set(who, line);
        const wait = this.last + this.o.minIntervalMs - Date.now();
        if (wait > 0) await this.o.sleep(wait);
        this.last = Date.now();
        await request();
      }
    } finally {
      this.serving = false;
    }
  }

  private async attempts(query: string, signal?: AbortSignal): Promise<string> {
    let lastError = new OverpassError("Overpass request failed", 502);
    for (const backoff of [0, ...this.o.backoffMs]) {
      if (signal?.aborted) throw new OverpassError("Overpass request cancelled", 499);
      if (backoff) await this.pause(backoff + Math.random() * (backoff / 2), signal);
      if (signal?.aborted) throw new OverpassError("Overpass request cancelled", 499);
      try {
        return await this.inTurn(() => {
          if (signal?.aborted) throw new OverpassError("Overpass request cancelled", 499);
          return this.once(query, signal);
        });
      } catch (e) {
        lastError = e instanceof OverpassError ? e : new OverpassError(String(e), 502);
        if (lastError.status === 499) throw lastError;
        const timedOut = lastError.status === 504 && this.o.retryTimeouts;
        if (!(timedOut || lastError.message.startsWith("retry"))) throw lastError;
      }
    }
    // After the last retry: say what happened in words, and that it is usually temporary.
    const why = lastError.message.replace(/^retry: /, "");
    throw new OverpassError(
      `OpenStreetMap's Overpass service is busy or cannot be reached (${why}). This is usually temporary: ` +
        "try again in a few minutes, or import the area's OpenStreetMap data into the project (Map data) so it is " +
        "read from there.",
      lastError.status,
    );
  }

  private async once(query: string, signal?: AbortSignal): Promise<string> {
    // A server that could not be reached a moment ago is not tried again for every tile: each would wait through
    // its retries (GIS showed "Loading streets…" for minutes while Overpass refused the connection).
    if (this.down && Date.now() < this.down.until) throw this.unreachable(this.down.code);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
    const stop = () => ctrl.abort();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      const res = await this.o.fetchImpl(this.o.endpoint, {
        method: "POST",
        headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: query }).toString(),
        signal: ctrl.signal,
        redirect: "error",
      });
      if (RETRY_STATUS.has(res.status))
        throw new OverpassError(`retry: Overpass answered ${res.status}`, 502);
      if (!res.ok) throw new OverpassError(`Overpass answered ${res.status}`, 502);
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > this.o.maxBytes) throw new OverpassError("Overpass response too large", 502);
      const body = await res.text();
      if (body.length > this.o.maxBytes) throw new OverpassError("Overpass response too large", 502);
      this.lastAnswer = Date.now();
      return body;
    } catch (e) {
      if (e instanceof OverpassError) throw e;
      if (signal?.aborted) throw new OverpassError("Overpass request cancelled", 499);
      if (ctrl.signal.aborted) throw new OverpassError("Overpass request timed out", 504);
      const code = connectionCode(e);
      if (code) {
        this.down = { until: Date.now() + UNREACHABLE_FOR_MS, code };
        throw this.unreachable(code);
      }
      throw new OverpassError(`retry: ${e instanceof Error ? e.message : String(e)}`, 502);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
  }

  /** Purpose: wait `ms` before a retry, or less when `signal` aborts (the deadline or the caller). */
  private pause(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return this.o.sleep(ms);
    if (signal.aborted) return Promise.resolve();
    return new Promise<void>((done) => {
      const stop = () => done();
      signal.addEventListener("abort", stop, { once: true });
      void this.o.sleep(ms).then(() => {
        signal.removeEventListener("abort", stop);
        done();
      });
    });
  }

  /** Purpose: the error for a server that cannot be reached: not retried, status 503. */
  private unreachable(code: string): OverpassError {
    return new OverpassError(
      `OpenStreetMap's Overpass service cannot be reached from this server (${code}). Check the server's ` +
        "network or set another Overpass server (MOBSIMLAB_OVERPASS_URL), or import the area's OpenStreetMap " +
        "data into the project (Map data) so it is read from there.",
      503,
    );
  }
}
