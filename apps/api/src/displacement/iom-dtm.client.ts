/**
 * IOM Displacement Tracking Matrix (DTM) API v3 (https://dtm.iom.int/data-and-analysis/dtm-api): a provider of the
 * outbound gateway (ADR-0017) behind the bundled `org.mobsimlab.iom-dtm` plugin. The API calls IOM with the
 * subscription key an Admin saved, so browsers never see the key. Same outbound rules as the other providers: https
 * endpoint, identifying User-Agent, timeout and size limit. Errors never include the key.
 *
 * The API gives the number of internally displaced people (IDPs) present per country (admin 0), first-level area
 * (admin 1) or second-level area (admin 2), per reporting date and assessment round, often split by the area the
 * IDPs came from. It has no area shapes.
 */

export const IOM_DTM_ENDPOINT = "https://dtmapi.iom.int/v3/displacement";
const USER_AGENT = "MobSimLab/0.1 (+https://github.com/homlo-bike/MobSimLab)";

export type DtmLevel = 0 | 1 | 2;

export interface DtmOptions {
  endpoint: string;
  timeoutMs: number;
  maxBytes: number;
  fetchImpl: typeof fetch;
}

export interface DtmCountry {
  pcode: string;
  name: string;
}

export interface DtmOperation {
  name: string;
  active: boolean;
  countryPcode: string;
  countryName: string;
}

/** What to fetch: one country, optionally one operation (crisis) and a span of reporting dates (yyyy-mm-dd). */
export interface DtmQuery {
  level: DtmLevel;
  country: string;
  operation?: string;
  from?: string;
  to?: string;
}

/** One row as IOM sends it (the fields MobSimLab reads). */
export interface DtmRecord {
  operation: string;
  admin0Name: string;
  admin0Pcode: string;
  admin1Name?: string;
  admin1Pcode?: string;
  admin2Name?: string;
  admin2Pcode?: string;
  numPresentIdpInd: number | null;
  reportingDate: string;
  roundNumber: number | null;
  displacementReason: string | null;
  numberMales: number | null;
  numberFemales: number | null;
  assessmentType: string | null;
}

/** Error with an HTTP status the API can pass on (502 upstream failure or refused key, 504 timeout). */
export class DtmError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface Envelope<T> {
  result?: T[];
  isSuccess?: boolean;
  errorMessages?: string[];
}

export class IomDtmClient {
  private readonly o: DtmOptions;

  constructor(options: Partial<DtmOptions> = {}) {
    this.o = {
      endpoint: IOM_DTM_ENDPOINT,
      timeoutMs: 60_000,
      maxBytes: 64 * 1024 * 1024,
      fetchImpl: fetch,
      ...options,
    };
  }

  /** Purpose: the countries DTM has data for. */
  async countries(apiKey: string): Promise<DtmCountry[]> {
    const rows = await this.get<{ admin0Name: string; admin0Pcode: string }>(apiKey, "country-list", {});
    return rows.map((r) => ({ pcode: r.admin0Pcode, name: r.admin0Name }));
  }

  /** Purpose: DTM's operations (crises), each in one country. */
  async operations(apiKey: string): Promise<DtmOperation[]> {
    const rows = await this.get<{
      operation: string;
      operationStatus: string;
      admin0Name: string;
      admin0Pcode: string;
    }>(apiKey, "operation-list", {});
    return rows.map((r) => ({
      name: r.operation,
      active: r.operationStatus === "Active",
      countryPcode: r.admin0Pcode,
      countryName: r.admin0Name,
    }));
  }

  /** Purpose: the IDP rows for one country at one admin level. An empty list when DTM has none for the query. */
  async displacement(apiKey: string, q: DtmQuery): Promise<DtmRecord[]> {
    const params: Record<string, string> = { Admin0Pcode: q.country };
    if (q.operation) params.Operation = q.operation;
    if (q.from) params.FromReportingDate = q.from;
    if (q.to) params.ToReportingDate = q.to;
    return this.get<DtmRecord>(apiKey, `admin${q.level}`, params);
  }

  private async get<T>(apiKey: string, path: string, params: Record<string, string>): Promise<T[]> {
    const url = `${this.o.endpoint}/${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ""}`;
    let res: Response;
    try {
      res = await this.o.fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json", "Ocp-Apim-Subscription-Key": apiKey },
        redirect: "error",
        signal: AbortSignal.timeout(this.o.timeoutMs),
      });
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new DtmError(
        timeout ? "IOM DTM did not answer in time" : "IOM DTM could not be reached",
        timeout ? 504 : 502,
      );
    }
    if (res.status === 401 || res.status === 403)
      throw new DtmError("IOM DTM refused the API key; an Admin should check it", 502);
    if (res.status === 429) throw new DtmError("IOM DTM asks to wait before the next request", 502);
    if (!res.ok) throw new DtmError(`IOM DTM answered ${res.status}`, 502);
    const length = Number(res.headers.get("content-length") ?? "0");
    if (length > this.o.maxBytes) throw new DtmError("IOM DTM's answer is too large; narrow the dates", 502);
    const text = await res.text();
    if (Buffer.byteLength(text) > this.o.maxBytes)
      throw new DtmError("IOM DTM's answer is too large; narrow the dates", 502);
    let body: Envelope<T>;
    try {
      body = JSON.parse(text) as Envelope<T>;
    } catch {
      throw new DtmError("IOM DTM did not answer with data", 502);
    }
    if (!Array.isArray(body.result)) throw new DtmError("IOM DTM did not answer with data", 502);
    // "No ... found matching your query" comes as isSuccess false with an empty result: no data, not a failure.
    if (body.isSuccess === false && body.result.length === 0) {
      const messages = (body.errorMessages ?? []).filter((m) => typeof m === "string");
      if (messages.some((m) => !/no .* found/i.test(m)))
        throw new DtmError(`IOM DTM: ${messages.join("; ").slice(0, 300)}`, 400);
    }
    return body.result;
  }
}

/** One area's IDPs on one reporting date, summed over the areas they came from. */
export interface DtmFigure {
  operation: string;
  /** The area's place code (P-code) and name at the level asked for. */
  pcode: string;
  name: string;
  admin0Pcode: string;
  admin0Name: string;
  admin1Pcode: string | null;
  admin1Name: string | null;
  reportingDate: string;
  round: number | null;
  idps: number;
  males: number | null;
  females: number | null;
  reasons: string[];
  assessment: string | null;
}

/**
 * Purpose: IOM's rows summed per area, operation, reporting date and round (IOM splits an area's IDPs by where
 * they came from). Output: newest date first, then by area code.
 */
export function figures(rows: DtmRecord[], level: DtmLevel): DtmFigure[] {
  const out = new Map<string, DtmFigure>();
  for (const r of rows) {
    const pcode = (level === 2 ? r.admin2Pcode : level === 1 ? r.admin1Pcode : r.admin0Pcode) ?? "";
    const name = (level === 2 ? r.admin2Name : level === 1 ? r.admin1Name : r.admin0Name) ?? "";
    const date = String(r.reportingDate ?? "").slice(0, 10);
    const key = [r.operation, pcode, date, r.roundNumber ?? ""].join("\u0000");
    let f = out.get(key);
    if (!f) {
      f = {
        operation: r.operation,
        pcode,
        name,
        admin0Pcode: r.admin0Pcode,
        admin0Name: r.admin0Name,
        admin1Pcode: level >= 1 ? (r.admin1Pcode ?? null) : null,
        admin1Name: level >= 1 ? (r.admin1Name ?? null) : null,
        reportingDate: date,
        round: r.roundNumber ?? null,
        idps: 0,
        males: null,
        females: null,
        reasons: [],
        assessment: r.assessmentType ?? null,
      };
      out.set(key, f);
    }
    f.idps += r.numPresentIdpInd ?? 0;
    if (r.numberMales !== null && r.numberMales !== undefined) f.males = (f.males ?? 0) + r.numberMales;
    if (r.numberFemales !== null && r.numberFemales !== undefined) f.females = (f.females ?? 0) + r.numberFemales;
    const reason = r.displacementReason?.trim();
    if (reason && !/^no reason/i.test(reason) && !f.reasons.includes(reason)) f.reasons.push(reason);
  }
  return [...out.values()].sort(
    (a, b) => b.reportingDate.localeCompare(a.reportingDate) || a.pcode.localeCompare(b.pcode),
  );
}
