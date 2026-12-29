import { Logger } from "@nestjs/common";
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

/**
 * The public Overpass servers asked in this order when `MOBSIMLAB_OVERPASS_URL` is not set: when one is down or
 * busy, the next is asked (B093: the default server answered 502 for hours while another one worked).
 */
export const DEFAULT_OVERPASS_URLS = [
  DEFAULT_OVERPASS_URL,
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const log = new Logger("Overpass");

/** Longest one server is waited for while other servers are left to ask, ms. */
const FAILOVER_AFTER_MS = 15_000;
const RETRY_STATUS = new Set([429, 502, 503, 504]);

/** Settings, with defaults for production. */
export interface OverpassOptions {
  /** The server; with `endpoints`, ignored. */
  endpoint: string;
  /** Servers asked in order, the next when one fails (default `overpassEndpoints()`). */
  endpoints?: string[];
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
  /**
   * Most requests under way on one server at once (default 1). Starts are still spaced by `minIntervalMs`. The
   * street tiles use 3 of a mirror's slots, so a screen of tiles loads faster and other work still gets its turn.
   */
  parallel?: number;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

/** Error with an HTTP status the API can pass on (502 upstream failure, 504 timeout). */
export class OverpassError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The server rejected the query itself (a 4xx answer): another server would too. */
    readonly rejected = false,
    /**
     * The request never left this server's line here: the deadline passed while other requests to the same
     * server had their turn. It says nothing about the server (SYR-B3).
     */
    readonly notSent = false,
  ) {
    super(message);
  }
}

/** Purpose: read the endpoint from `MOBSIMLAB_OVERPASS_URL` (the first of a list); only https URLs are accepted. */
export function overpassEndpoint(env: NodeJS.ProcessEnv = process.env): string {
  return overpassEndpoints(env)[0]!;
}

/**
 * Purpose: the servers to ask, in order: `MOBSIMLAB_OVERPASS_URL` (one URL or several separated by commas), else
 * the public servers in `DEFAULT_OVERPASS_URLS`. Only https URLs are accepted.
 */
export function overpassEndpoints(env: NodeJS.ProcessEnv = process.env): string[] {
  const v = env.MOBSIMLAB_OVERPASS_URL?.trim();
  if (!v) return [...DEFAULT_OVERPASS_URLS];
  return v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => z.url({ protocol: /^https$/ }).parse(x));
}

/** Purpose: a server's host name for messages ("overpass-api.de"). */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Overpass client over one or more servers: asks them in order and the next one when a server is down, busy or
 * slow, so one dead public server does not stop the tools (B093). A server that just failed is not asked for a
 * minute while another may answer. A query the server rejects as wrong (400) and a cancelled request are not asked again elsewhere; a server
 * that refuses this one (403 when it blocks this server, 404 for a moved address) is passed over.
 */
export class OverpassClient {
  private readonly servers: OverpassServer[];
  private readonly deadlineMs?: number;

  constructor(options: Partial<OverpassOptions> = {}) {
    const eps = options.endpoints ?? (options.endpoint ? [options.endpoint] : overpassEndpoints());
    this.deadlineMs = options.deadlineMs;
    this.servers = eps.map((endpoint) => new OverpassServer({ ...options, endpoint }));
  }

  /**
   * Purpose: run one Overpass QL query on the first server that answers.
   * Output: the response body. Throws OverpassError when no server answered: the last server's error, naming
   * what each server did when there were several. `onAnswer` is told which server answered. `deadlineMs` takes
   * the place of the client's deadline for this query (work in the background waits longer than a person).
   */
  async run(
    query: string,
    signal?: AbortSignal,
    onAnswer?: (endpoint: string) => void,
    opts: { deadlineMs?: number } = {},
  ): Promise<string> {
    if (this.servers.length === 1) {
      const body = await (opts.deadlineMs === undefined
        ? this.servers[0]!.run(query, signal)
        : this.servers[0]!.run(query, signal, { deadlineMs: opts.deadlineMs }));
      onAnswer?.(this.servers[0]!.endpoint);
      return body;
    }
    // A server that failed a moment ago is not asked while another one may answer: with every server down
    // (Syria, 23 Dec 2026: one answered 502, two served a broken database, one 504), each request waited for all
    // four in turn. Of those, only the one that failed longest ago is tried, last.
    const fresh = this.servers.filter((x) => !x.failing());
    const failing = this.servers.filter((x) => x.failing()).sort((a, b) => a.failingSince - b.failingSince);
    const order = failing.length ? [...fresh, failing[0]!] : fresh;
    const started = Date.now();
    const tried: string[] = [];
    let last: OverpassError | null = null;
    for (let i = 0; i < order.length; i++) {
      const s = order[i]!;
      const isLast = i === order.length - 1;
      // With a deadline, a server is waited for a short while when others are left, and the last one for the
      // rest of the time.
      let deadline = opts.deadlineMs ?? this.deadlineMs;
      if (deadline !== undefined) {
        const left = deadline - (Date.now() - started);
        if (left <= 0) break;
        deadline = isLast ? left : Math.min(left, FAILOVER_AFTER_MS);
      }
      try {
        const body = await s.run(query, signal, { deadlineMs: deadline, retry: isLast });
        s.answered();
        onAnswer?.(s.endpoint);
        // Which server answered when another did not: the log shows the failover at work (B093).
        if (tried.length) log.log(`${s.host} answered after: ${tried.join(" ")}`);
        else log.debug(`${s.host} answered`);
        return body;
      } catch (e) {
        const err = e instanceof OverpassError ? e : new OverpassError(String(e), 502);
        // Cancelled, or the query itself is wrong: another server would say the same.
        if (err.status === 499 || err.status < 500 || err.rejected) throw err;
        // Still waiting for its turn here: the server was not asked, so it is not taken as failing.
        if (err.notSent) log.warn(`${s.host} was not asked: ${err.message}`);
        else {
          s.failed();
          log.warn(`${s.host} did not answer: ${err.message}`);
        }
        last = err;
        tried.push(`${s.host}: ${err.message}`);
      }
    }
    const final = last ?? new OverpassError("Overpass request failed", 502);
    throw new OverpassError(
      `No OpenStreetMap Overpass server answered. ${tried.join(" ")} Try again later, set another Overpass ` +
        "server (MOBSIMLAB_OVERPASS_URL), or import the area's OpenStreetMap data into the project (Map data) so " +
        "it is read from there.",
      final.status,
    );
  }
}

/**
 * Longest a request a person waits for (a map tile, the areas round a point, the country of a point) waits for
 * Overpass, ms: well under the 90 s after which a reverse proxy gives up, so the tools say OpenStreetMap is slow
 * instead of waiting for minutes (GIS showed "Loading streets…").
 */
export const INTERACTIVE_DEADLINE_MS = 40_000;

/**
 * Longest work in the background that nobody waits on (the countries of a population import) waits for Overpass,
 * ms: a busy server is given more time than a person would wait, so one slow answer does not stop the import.
 */
export const BACKGROUND_DEADLINE_MS = 3 * 60_000;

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

/** Purpose: the error an Overpass HTML error page states, in one short line, or "no data". */
export function overpassPageError(html: string): string {
  const m = /<strong[^>]*>\s*Error\s*<\/strong>\s*:?\s*([^<]*)/i.exec(html);
  const text = (m?.[1] ?? "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 200) : "no data";
}

/** One Overpass server: its queue, retries, deadline and health. */
/** Failures counted across all servers, so their order is known even within one millisecond. */
let failures = 0;

class OverpassServer {
  private readonly o: OverpassOptions;
  /** Until when this server is not asked while others may answer: it failed a request a moment ago. */
  private failingUntil = 0;
  /**
   * The place of its last failed request among all failures (0: never). Not a time: several servers failing within
   * one millisecond took the same time, and the one that failed longest ago was then not the one tried (SYR-B3).
   */
  failingSince = 0;
  /** The requests waiting for their turn, per person ("" for work outside a person's request). */
  private readonly lines = new Map<string, (() => Promise<void>)[]>();
  private serving = false;
  private last = 0;
  /** Requests under way now, and the wake-up for the loop waiting for one of them to end. */
  private underWay = 0;
  private slotFree: (() => void) | null = null;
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
      endpoint: DEFAULT_OVERPASS_URL,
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
  async run(
    query: string,
    signal?: AbortSignal,
    opts: { deadlineMs?: number; retry?: boolean } = {},
  ): Promise<string> {
    const deadlineMs = "deadlineMs" in opts ? opts.deadlineMs : this.o.deadlineMs;
    const retry = opts.retry ?? true;
    if (!deadlineMs) return this.attempts(query, signal, retry);
    const seconds = Math.round(deadlineMs / 1000);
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
    const timer = setTimeout(() => late.abort(), deadlineMs);
    let sent = false;
    try {
      const body = await this.attempts(
        query,
        signal ? AbortSignal.any([signal, late.signal]) : late.signal,
        retry,
        () => (sent = true),
      );
      this.slowStreak = 0;
      return body;
    } catch (e) {
      // Past the deadline: OpenStreetMap is too slow now; the caller is told at once, not asked to retry.
      if (late.signal.aborted && !signal?.aborted) {
        // Never sent: the deadline passed in the line here, behind other requests to this server. The server is
        // not slow for that, and the log does not say it did not answer (SYR-B3: a railway check's street
        // tiles filled the line, and every server was logged as timing out).
        if (!sent)
          throw new OverpassError(
            `OpenStreetMap's Overpass service had too many requests from this server waiting to answer this one ` +
              `within ${seconds} s. Try again in a moment, or import the area's OpenStreetMap data into the ` +
              "project (Map data) so it is read from there.",
            503,
            false,
            true,
          );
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
  private inTurn<T>(f: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const who = currentLogContext()?.userId ?? "";
    return new Promise<T>((resolve, reject) => {
      const line = this.lines.get(who) ?? [];
      const job = () => {
        signal?.removeEventListener("abort", leave);
        return Promise.resolve().then(f).then(resolve, reject);
      };
      // Cancelled or past its deadline while waiting: it leaves the line at once, instead of waiting for its turn
      // to fail then (SYR-B3: tiles a person no longer waited for kept the line full).
      const leave = () => {
        const mine = this.lines.get(who);
        const at = mine?.indexOf(job) ?? -1;
        if (at < 0) return;
        mine!.splice(at, 1);
        if (!mine!.length) this.lines.delete(who);
        reject(new OverpassError("Overpass request cancelled", 499));
      };
      signal?.addEventListener("abort", leave, { once: true });
      line.push(job);
      this.lines.set(who, line);
      void this.serve();
    });
  }

  /**
   * Purpose: work through the waiting requests, at most `parallel` under way at once (one by default), a
   * request per person in turn.
   */
  private async serve(): Promise<void> {
    if (this.serving) return;
    this.serving = true;
    const most = Math.max(1, Math.floor(this.o.parallel ?? 1));
    try {
      for (;;) {
        if (this.underWay >= most) {
          await new Promise<void>((r) => (this.slotFree = r));
          continue;
        }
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
        this.underWay++;
        const done = request().finally(() => {
          this.underWay--;
          const free = this.slotFree;
          this.slotFree = null;
          free?.();
        });
        if (most === 1) await done;
      }
    } finally {
      this.serving = false;
    }
  }

  /** Purpose: the server's address, recorded as where an import's data came from. */
  get endpoint(): string {
    return this.o.endpoint;
  }

  /** Purpose: the server's host name, for messages. */
  get host(): string {
    return hostOf(this.o.endpoint);
  }

  /** Purpose: whether the server failed a request a moment ago (it is then asked after the others). */
  failing(): boolean {
    return Date.now() < this.failingUntil;
  }

  /** Purpose: note that the server failed a request: others are asked instead for a minute. */
  failed(): void {
    this.failingSince = ++failures;
    this.failingUntil = Date.now() + UNREACHABLE_FOR_MS;
  }

  /** Purpose: note that the server answered: it is asked in its place again. */
  answered(): void {
    this.failingUntil = 0;
  }

  /** Purpose: the query with its retries (`retry`: after a busy answer or a timeout, with backoff). */
  private async attempts(
    query: string,
    signal?: AbortSignal,
    retry = true,
    onSent?: () => void,
  ): Promise<string> {
    let lastError = new OverpassError("Overpass request failed", 502);
    for (const backoff of [0, ...(retry ? this.o.backoffMs : [])]) {
      if (signal?.aborted) throw new OverpassError("Overpass request cancelled", 499);
      if (backoff) await this.pause(backoff + Math.random() * (backoff / 2), signal);
      if (signal?.aborted) throw new OverpassError("Overpass request cancelled", 499);
      try {
        return await this.inTurn(() => {
          if (signal?.aborted) throw new OverpassError("Overpass request cancelled", 499);
          return this.once(query, signal, onSent);
        }, signal);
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

  private async once(query: string, signal?: AbortSignal, onSent?: () => void): Promise<string> {
    // A server that could not be reached a moment ago is not tried again for every tile: each would wait through
    // its retries (GIS showed "Loading streets…" for minutes while Overpass refused the connection).
    if (this.down && Date.now() < this.down.until) throw this.unreachable(this.down.code);
    onSent?.();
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
      // Only a 400 says the query itself is wrong (another server would say the same). Any other refusal (403
      // when a server blocks this one, 404 for a moved address) is about this server: the next one is asked.
      if (!res.ok) throw new OverpassError(`Overpass answered ${res.status}`, 502, res.status === 400);
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > this.o.maxBytes) throw new OverpassError("Overpass response too large", 502);
      const body = await res.text();
      if (body.length > this.o.maxBytes) throw new OverpassError("Overpass response too large", 502);
      // A server whose database is broken answers 200 with an HTML error page instead of the data: another
      // server is asked, and no caller tries to read the page as data (B105: every tile answered 500).
      if (/text\/html/i.test(res.headers.get("content-type") ?? ""))
        throw new OverpassError(`Overpass answered with an error page (${overpassPageError(body)})`, 502);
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
