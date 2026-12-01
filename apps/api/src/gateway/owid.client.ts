import { z } from "zod";
import { TryAgain, withRetries } from "./retry";
import { USER_AGENT } from "./user-agent";

/**
 * Our World in Data energy dataset client: a provider of the outbound gateway (ADR-0017). The appraisal
 * (ADR-0045) reads the emission intensity of each country's electricity from it (column
 * `carbon_intensity_elec`, from Ember and the Energy Institute, CC BY 4.0). Same outbound rules as the other
 * providers: https endpoint, identifying User-Agent, timeout, size limit, retries with backoff on 429/5xx and
 * timeouts. The file is read once a day and kept as a small table of the latest year per country.
 */

export const DEFAULT_OWID_ENERGY_URL =
  "https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv";
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const DAY_MS = 24 * 3600 * 1000;

/** Settings, with defaults for production. */
export interface OwidOptions {
  url: string;
  timeoutMs: number;
  maxBytes: number;
  backoffMs: number[];
  cacheMs: number;
  fetchImpl: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

/** Error with an HTTP status the API can pass on (502 upstream failure, 504 timeout). */
export class OwidError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The emission intensity of a country's electricity in one year. */
export interface GridIntensity {
  year: number;
  /** kg CO2e per kWh generated (life-cycle, as Ember counts it). */
  kgPerKwh: number;
}

/** Purpose: read the file's address from `MOBSIMLAB_OWID_ENERGY_URL`; only https URLs are accepted. */
export function owidEnergyUrl(env: NodeJS.ProcessEnv = process.env): string {
  const v = env.MOBSIMLAB_OWID_ENERGY_URL;
  if (!v) return DEFAULT_OWID_ENERGY_URL;
  return z.url({ protocol: /^https$/ }).parse(v);
}

/** Purpose: split one CSV line into fields (the dataset quotes fields that hold commas). */
function fields(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * Purpose: the latest emission intensity of the electricity of every country in the dataset, by ISO alpha-3
 * code (aggregates such as continents have no code and are left out; the EU is kept as "EUU", as the World
 * Bank names it). Inputs: the CSV text. Output: code → latest year and kg CO2e per kWh. No side effects.
 */
export function parseGridIntensity(csv: string): Map<string, GridIntensity> {
  const lines = csv.split(/\r?\n/);
  const head = fields(lines[0] ?? "");
  const iCountry = head.indexOf("country");
  const iYear = head.indexOf("year");
  const iIso = head.indexOf("iso_code");
  const iCi = head.indexOf("carbon_intensity_elec");
  if (iCountry < 0 || iYear < 0 || iIso < 0 || iCi < 0)
    throw new OwidError("Our World in Data answered a file without the expected columns", 502);
  const out = new Map<string, GridIntensity>();
  for (let n = 1; n < lines.length; n++) {
    const line = lines[n]!;
    if (!line) continue;
    const f = fields(line);
    const code = f[iIso] || (f[iCountry] === "European Union (27)" ? "EUU" : "");
    const year = Number(f[iYear]);
    const g = Number(f[iCi]);
    if (!/^[A-Z]{3}$/.test(code) || !f[iCi] || !Number.isFinite(g) || g < 0 || !Number.isInteger(year))
      continue;
    const had = out.get(code);
    if (!had || year > had.year) out.set(code, { year, kgPerKwh: g / 1000 });
  }
  return out;
}

export class OwidClient {
  private readonly o: OwidOptions;
  private table: { at: number; value: Promise<Map<string, GridIntensity>> } | null = null;

  constructor(options: Partial<OwidOptions> = {}) {
    this.o = {
      url: owidEnergyUrl(),
      timeoutMs: 60_000,
      maxBytes: 40 * 1024 * 1024,
      backoffMs: [2_000, 6_000],
      cacheMs: DAY_MS,
      fetchImpl: (...a) => fetch(...a),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => Date.now(),
      ...options,
    };
  }

  /**
   * Purpose: the latest emission intensity of a country's electricity, or null when the dataset has none.
   * Inputs: ISO 3166-1 alpha-3 code (or "EUU" for the European Union).
   */
  async grid(iso3: string): Promise<GridIntensity | null> {
    const c = iso3.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(c)) throw new OwidError(`not a country code: "${iso3.slice(0, 10)}"`, 400);
    return (await this.all()).get(c) ?? null;
  }

  private all(): Promise<Map<string, GridIntensity>> {
    if (this.table && this.o.now() - this.table.at < this.o.cacheMs) return this.table.value;
    const value = withRetries(this.o, async () => {
      try {
        return parseGridIntensity(await this.once());
      } catch (e) {
        const err = e instanceof OwidError ? e : new OwidError(String(e), 502);
        throw err.status === 504 || err.message.startsWith("retry") ? new TryAgain(err) : err;
      }
    });
    value.catch(() => {
      if (this.table?.value === value) this.table = null;
    });
    this.table = { at: this.o.now(), value };
    return value;
  }

  private async once(): Promise<string> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs);
    try {
      const res = await this.o.fetchImpl(this.o.url, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/csv" },
        signal: ctrl.signal,
        redirect: "error",
      });
      if (RETRY_STATUS.has(res.status))
        throw new OwidError(`retry: Our World in Data answered ${res.status}`, 502);
      if (!res.ok) throw new OwidError(`Our World in Data answered ${res.status}`, 502);
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > this.o.maxBytes) throw new OwidError("Our World in Data file too large", 502);
      const text = await res.text();
      if (text.length > this.o.maxBytes) throw new OwidError("Our World in Data file too large", 502);
      return text;
    } catch (e) {
      if (e instanceof OwidError) throw e;
      if (ctrl.signal.aborted) throw new OwidError("Our World in Data request timed out", 504);
      throw new OwidError(`retry: ${e instanceof Error ? e.message : String(e)}`, 502);
    } finally {
      clearTimeout(timer);
    }
  }
}
