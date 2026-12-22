import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Logger } from "@nestjs/common";
import { z } from "zod";
import { TryAgain, withRetries } from "./retry";
import { USER_AGENT } from "./user-agent";

/**
 * Open-Meteo historical weather client: a provider of the outbound gateway (ADR-0017). The project climate
 * (ADR-0020 weather day types) reads 30 years of daily air temperatures at the project's location and keeps,
 * per month, the average of the daily mean, maximum and minimum and the spread of the daily maximum and
 * minimum. The project keeps its own copy, so a run does not depend on the service.
 *
 * Licence: the data is CC BY 4.0 (credit "Weather data by Open-Meteo.com"). The free API is for
 * non-commercial use; a commercial installation sets its own endpoint and key (`MOBSIMLAB_OPENMETEO_URL`, and
 * the secret file `openmeteo_api_key`). Same outbound rules as the other providers: https endpoint, identifying
 * User-Agent, timeout, size limit, retries with backoff on 5xx and failed connections. Answers are cached for a
 * day. A request limit (429) and a timeout are not tried again: either would only hold the request longer (up to
 * 90 s) and spend more of the limit. After a 429 the service is not asked for a few minutes, or until the next UTC
 * day when it says its daily limit is exceeded; requests meanwhile fail at once. Requests to the free API are spaced
 * to stay within its limits (`FREE_LIMITS`) and tried once. Every failure is logged with its cause.
 */

export const DEFAULT_OPENMETEO_URL = "https://archive-api.open-meteo.com/v1/archive";
/** The climate normal period the monthly figures cover (WMO standard normal). */
export const CLIMATE_YEARS = { from: 1991, to: 2020 } as const;
const RETRY_STATUS = new Set([500, 502, 503, 504]);
const DAY_MS = 24 * 3600 * 1000;
/** How long Open-Meteo is not asked after it answered 429 (its minutely, hourly or daily request limit), ms. */
export const LIMITED_FOR_MS = 5 * 60_000;
/** The daily temperatures asked for: the variables of one climate request. */
const DAILY_VARIABLES = ["temperature_2m_mean", "temperature_2m_max", "temperature_2m_min"] as const;
/**
 * The free API's request limits, in its counted calls (https://open-meteo.com/en/terms): a call asking for more
 * than two weeks or ten variables counts as several (`callWeight`). Open-Meteo counts them per IP address; the
 * requests are spaced per API process and from its start, which fits the one API process an installation runs
 * (a second process, or a restart within the hour, can still meet a 429, which is then handled as before).
 */
export const FREE_LIMITS = [
  { windowMs: 60_000, calls: 600 },
  { windowMs: 3600_000, calls: 5_000 },
  { windowMs: DAY_MS, calls: 10_000 },
] as const;
/**
 * Longest a climate request waits for its turn under the free API's limits before it is refused, ms: with the
 * request's own 30 s timeout, well within the 90 s a reverse proxy waits.
 */
export const MAX_TURN_WAIT_MS = 45_000;

/**
 * Purpose: how many calls Open-Meteo counts for one request: days / 14 × variables / 10, at least 1, the formula
 * Open-Meteo gives for its fractional counting (https://open-meteo.com/en/pricing). Thirty years of three daily
 * temperatures count as about 235 calls, so the free API's 600 a minute let two through, and its 5,000 an hour about
 * twenty. A reading with a floor of 1 on each factor (783 calls) does not fit what the Syria instance saw on 22 Dec:
 * one request would then count more than the 600 a minute allows, yet four went through in a minute. Should
 * Open-Meteo count more, its 429 is still handled as before (not asked for a while).
 */
export function callWeight(days: number, variables: number): number {
  return Math.max(1, (days / 14) * (variables / 10));
}

/** Days in the climate normal period, both ends included. */
const CLIMATE_DAYS = Math.round(
  (Date.UTC(CLIMATE_YEARS.to, 11, 31) - Date.UTC(CLIMATE_YEARS.from, 0, 1)) / DAY_MS + 1,
);

const log = new Logger("OpenMeteo");

/** Settings, with defaults for production. */
export interface OpenMeteoOptions {
  endpoint: string;
  apiKey: string | null;
  timeoutMs: number;
  maxBytes: number;
  backoffMs: number[];
  cacheMs: number;
  cacheSize: number;
  /** How long the service is not asked after a 429, ms. */
  limitedForMs: number;
  /**
   * The request limits requests are spaced to fit (calls per window, as Open-Meteo counts them): the free API's by
   * default, none with an API key or another endpoint (a plan or server of one's own has limits of its own).
   */
  limits: readonly { windowMs: number; calls: number }[];
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

/**
 * Error with an HTTP status the API can pass on (502 upstream failure, 503 request limit reached, 504 timeout,
 * 400 bad place).
 */
export class OpenMeteoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** One month's climate, °C. */
export interface MonthClimate {
  /** Average of the daily mean temperature. */
  mean_c: number;
  /** Average of the daily maximum. */
  max_c: number;
  /** Average of the daily minimum. */
  min_c: number;
  /** Standard deviation of the daily maximum (how far a hot day goes above the average). */
  max_sd_c: number;
  /** Standard deviation of the daily minimum. */
  min_sd_c: number;
}

/** The climate at a place: twelve months, January first. */
export interface Climate {
  lat: number;
  lon: number;
  from_year: number;
  to_year: number;
  months: MonthClimate[];
}

/**
 * Purpose: the endpoint from `MOBSIMLAB_OPENMETEO_URL` (https only) and the key from the secret file
 * `openmeteo_api_key` in the secrets folder, or else from `MOBSIMLAB_OPENMETEO_APIKEY` (older installs; a file
 * keeps the key out of the container's environment, which `docker inspect` shows).
 */
export function openMeteoSettings(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (path: string) => string = (p) => readFileSync(p, "utf8"),
): {
  endpoint: string;
  apiKey: string | null;
} {
  const v = env.MOBSIMLAB_OPENMETEO_URL;
  const endpoint = v
    ? z
        .url({ protocol: /^https$/ })
        .parse(v)
        .replace(/\/+$/, "")
    : DEFAULT_OPENMETEO_URL;
  let fromFile = "";
  try {
    fromFile = readFile(join(env.MOBSIMLAB_SECRETS_DIR || "/run/secrets", "openmeteo_api_key")).trim();
  } catch {
    // no secret file
  }
  return { endpoint, apiKey: fromFile || env.MOBSIMLAB_OPENMETEO_APIKEY?.trim() || null };
}

const series = z.array(z.number().nullable()).max(20_000);
const answer = z.object({
  daily: z.object({
    time: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(20_000),
    temperature_2m_mean: series,
    temperature_2m_max: series,
    temperature_2m_min: series,
  }),
});

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Purpose: the monthly climate from daily temperatures.
 * Inputs: dates (YYYY-MM-DD) and the daily mean, maximum and minimum (null where missing).
 * Output: twelve months; a month without data throws.
 */
export function monthlyClimate(
  time: string[],
  mean: (number | null)[],
  max: (number | null)[],
  min: (number | null)[],
): MonthClimate[] {
  const acc = Array.from({ length: 12 }, () => ({ n: 0, mean: 0, max: 0, min: 0, max2: 0, min2: 0 }));
  time.forEach((d, i) => {
    const a = mean[i];
    const hi = max[i];
    const lo = min[i];
    if (a == null || hi == null || lo == null) return;
    const m = acc[Number(d.slice(5, 7)) - 1]!;
    m.n += 1;
    m.mean += a;
    m.max += hi;
    m.min += lo;
    m.max2 += hi * hi;
    m.min2 += lo * lo;
  });
  return acc.map((m, i) => {
    if (m.n < 2) throw new OpenMeteoError(`Open-Meteo has no temperatures for month ${i + 1}`, 502);
    const sd = (sum: number, sum2: number) => Math.sqrt(Math.max(0, (sum2 - (sum * sum) / m.n) / (m.n - 1)));
    return {
      mean_c: round1(m.mean / m.n),
      max_c: round1(m.max / m.n),
      min_c: round1(m.min / m.n),
      max_sd_c: round1(sd(m.max, m.max2)),
      min_sd_c: round1(sd(m.min, m.min2)),
    };
  });
}

export class OpenMeteoClient {
  private readonly o: OpenMeteoOptions;
  private readonly cache = new Map<string, { at: number; value: Promise<Climate> }>();
  /** Until when the service is not asked (it answered 429), and what it said. */
  private limited: { until: number; reason: string } | null = null;
  /** The requests made or given a turn within the longest limit window: when each starts and the calls it counts. */
  private readonly turns: { at: number; calls: number }[] = [];

  constructor(options: Partial<OpenMeteoOptions> = {}) {
    const settings = { ...openMeteoSettings(), ...options };
    const free = !settings.apiKey && settings.endpoint === DEFAULT_OPENMETEO_URL;
    this.o = {
      ...settings,
      limits: free ? FREE_LIMITS : [],
      timeoutMs: 30_000,
      maxBytes: 4 * 1024 * 1024,
      backoffMs: [1_000, 3_000],
      cacheMs: DAY_MS,
      cacheSize: 200,
      limitedForMs: LIMITED_FOR_MS,
      fetchImpl: (...a) => fetch(...a),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => Date.now(),
      ...options,
    };
  }

  /**
   * Purpose: the monthly climate of 1991–2020 at a place.
   * Inputs: latitude and longitude in degrees; rounded to 0.1° (about the weather model's grid), which
   * also keeps the project's exact location out of the request.
   */
  climate(lat: number, lon: number): Promise<Climate> {
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180)
      throw new OpenMeteoError("not a place", 400);
    const la = Math.round(lat * 10) / 10;
    const lo = Math.round(lon * 10) / 10;
    const key = `${la}/${lo}`;
    const hit = this.cache.get(key);
    if (hit && this.o.now() - hit.at < this.o.cacheMs) return hit.value;
    // Open-Meteo refused requests a moment ago (request limit): answer at once instead of spending more of it.
    if (this.limited && this.o.now() < this.limited.until) {
      log.warn(`climate at ${key} not asked: Open-Meteo request limit (${this.limited.reason})`);
      return Promise.reject(new OpenMeteoError(`Open-Meteo request limit: ${this.limited.reason}`, 503));
    }
    const q = new URLSearchParams({
      latitude: String(la),
      longitude: String(lo),
      start_date: `${CLIMATE_YEARS.from}-01-01`,
      end_date: `${CLIMATE_YEARS.to}-12-31`,
      daily: DAILY_VARIABLES.join(","),
      timezone: "auto",
    });
    if (this.o.apiKey) q.set("apikey", this.o.apiKey);
    // Asked in turn, spaced to stay within the request limits: a project with 22 climate zones asked for all of
    // them, Open-Meteo let 4 through and refused the rest (and every request after them) for minutes (Syria, 22 Dec).
    let turn: { at: number; calls: number } | null;
    try {
      turn = this.turn(callWeight(CLIMATE_DAYS, DAILY_VARIABLES.length));
    } catch (e) {
      log.warn(`climate at ${key} not asked: ${e instanceof Error ? e.message : String(e)}`);
      return Promise.reject(e);
    }
    const wait = turn ? turn.at - this.o.now() : 0;
    const asked = wait > 0 ? this.o.sleep(wait) : Promise.resolve();
    const value = asked
      .then(() => {
        // Refused while this one waited for its turn: asking anyway would keep the service refusing for longer.
        if (this.limited && this.o.now() < this.limited.until) {
          // Not sent, so not counted: its turn goes back for the requests after it.
          if (turn) this.turns.splice(this.turns.indexOf(turn), 1);
          throw new OpenMeteoError(`Open-Meteo request limit: ${this.limited.reason}`, 503);
        }
        // Under the free API's limits a request is tried once: a retry would count again without a turn of its own,
        // and with the wait for its turn it could outlast the reverse proxy (90 s). The app asks again later.
        return this.o.limits.length
          ? this.once(`${this.o.endpoint}?${q}`).catch(unretried)
          : this.attempts(`${this.o.endpoint}?${q}`);
      })
      .then((body) => {
        const parsed = answer.safeParse(body);
        if (!parsed.success) throw new OpenMeteoError("Open-Meteo answered an unexpected document", 502);
        const d = parsed.data.daily;
        return {
          lat: la,
          lon: lo,
          from_year: CLIMATE_YEARS.from,
          to_year: CLIMATE_YEARS.to,
          months: monthlyClimate(d.time, d.temperature_2m_mean, d.temperature_2m_max, d.temperature_2m_min),
        };
      });
    value.catch((e: unknown) => {
      this.cache.delete(key);
      log.warn(`climate at ${key} failed: ${e instanceof Error ? e.message : String(e)}`);
    });
    if (this.cache.size >= this.o.cacheSize) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: this.o.now(), value });
    return value;
  }

  /**
   * Purpose: give a request of `calls` counted calls the first turn that keeps every limit window within its
   * calls. Output: the turn (when it starts and what it counts), null without limits. Throws OpenMeteoError 503 when that is longer than
   * `MAX_TURN_WAIT_MS` (the hourly or daily limit is spent): asking anyway would be refused, and would keep the
   * service refusing for longer.
   */
  private turn(calls: number): { at: number; calls: number } | null {
    const now = this.o.now();
    if (!this.o.limits.length) return null;
    const longest = Math.max(...this.o.limits.map((l) => l.windowMs));
    while (this.turns.length && this.turns[0]!.at <= now - longest) this.turns.shift();
    // Spread over the shortest window rather than all at its start: each request then waits a short while for its
    // turn instead of the third waiting most of a minute.
    const shortest = this.o.limits.reduce((a, b) => (b.windowMs < a.windowMs ? b : a));
    const last = this.turns.at(-1);
    let at = last
      ? Math.max(now, last.at + shortest.windowMs / Math.max(1, Math.floor(shortest.calls / calls)))
      : now;
    for (let moved = true; moved;) {
      moved = false;
      for (const l of this.o.limits) {
        // The turns in the window ending at `at`, and those given later turns (they will be in it too).
        const inWindow = this.turns.filter((t) => t.at > at - l.windowMs);
        const used = inWindow.reduce((sum, t) => sum + t.calls, 0);
        // A request counting more than the whole window still goes when the window is empty.
        if (used > 0 && used + calls > l.calls) {
          // Wait until the oldest turn in the window has left it.
          at = inWindow[0]!.at + l.windowMs;
          moved = true;
        }
      }
    }
    const wait = at - now;
    if (wait > MAX_TURN_WAIT_MS) {
      const when = new Date(at).toISOString().slice(11, 16);
      throw new OpenMeteoError(
        `Open-Meteo request limit: the free API's limit is used up until ${when} UTC`,
        503,
      );
    }
    const turn = { at, calls };
    this.turns.push(turn);
    this.turns.sort((a, b) => a.at - b.at);
    return turn;
  }

  private attempts(url: string): Promise<unknown> {
    return withRetries(this.o, async () => {
      try {
        return await this.once(url);
      } catch (e) {
        const err = e instanceof OpenMeteoError ? e : new OpenMeteoError(String(e), 502);
        // What `once` marks with "retry" (a busy host, a failed connection) may be tried again.
        if (!err.message.startsWith("retry: ")) throw err;
        log.warn(`${err.message.slice(7)}; trying again`);
        throw new TryAgain(new OpenMeteoError(err.message.slice(7), err.status));
      }
    });
  }

  private async once(url: string): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
    try {
      const res = await this.o.fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: ctrl.signal,
        redirect: "error",
      });
      if (res.status === 429) {
        const reason = await limitReason(res);
        this.limited = { until: limitedUntil(this.o.now(), this.o.limitedForMs, reason), reason };
        throw new OpenMeteoError(`Open-Meteo request limit: ${reason}`, 503);
      }
      if (RETRY_STATUS.has(res.status))
        throw new OpenMeteoError(`retry: Open-Meteo answered ${res.status}`, 502);
      if (res.status === 400) throw new OpenMeteoError("Open-Meteo has no weather for this place", 400);
      if (!res.ok) throw new OpenMeteoError(`Open-Meteo answered ${res.status}`, 502);
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > this.o.maxBytes) throw new OpenMeteoError("Open-Meteo response too large", 502);
      const text = await res.text();
      if (text.length > this.o.maxBytes) throw new OpenMeteoError("Open-Meteo response too large", 502);
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new OpenMeteoError("Open-Meteo answered something other than JSON", 502);
      }
    } catch (e) {
      if (e instanceof OpenMeteoError) throw e;
      if (ctrl.signal.aborted)
        throw new OpenMeteoError(`Open-Meteo request timed out after ${this.o.timeoutMs / 1000} s`, 504);
      throw new OpenMeteoError(`retry: ${e instanceof Error ? e.message : String(e)}`, 502);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Purpose: an error of a request tried once, without the "retry: " mark meant for `attempts`. */
function unretried(e: unknown): never {
  const err = e instanceof OpenMeteoError ? e : new OpenMeteoError(String(e), 502);
  throw err.message.startsWith("retry: ") ? new OpenMeteoError(err.message.slice(7), err.status) : err;
}

/**
 * Purpose: until when Open-Meteo is not asked after a 429: the start of the next UTC day when it says the daily
 * limit is exceeded ("Daily API request limit exceeded. Please try again tomorrow."; the free API's day is UTC),
 * else `forMs` from now (the minutely or hourly limit).
 */
export function limitedUntil(now: number, forMs: number, reason: string): number {
  if (!/\bdaily\b/i.test(reason)) return now + forMs;
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** Purpose: what Open-Meteo said with its 429 (`{"reason": "Daily API request limit exceeded…"}`), short. */
async function limitReason(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const reason = (JSON.parse(text) as { reason?: unknown }).reason;
    if (typeof reason === "string" && reason) return reason.slice(0, 200);
  } catch {
    // not JSON
  }
  return "answered 429";
}
