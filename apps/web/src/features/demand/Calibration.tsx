/**
 * Calibration of the demand model (09 §2.3): observed weekday boardings of lines and stops read from CSV (an
 * agent's import and the traffic counts), and the observed data a run is given, with the boardings typed per stop.
 */
import { tNow } from "../../i18n/i18n";
import type { Mode, ObservedDemand } from "./api";
import type { ObservedCount, ObservedDoc } from "./zones";

const SHARE_MODES: Mode[] = ["car", "transit", "walk", "cycle"];
/** Largest number of observed counts (apps/api and the worker take as many). */
export const MAX_COUNTS = 5000;

/** Purpose: one CSV line as fields; double quotes enclose fields with commas, and "" is a quote. */
export function csvFields(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === ";" || c === "\t") {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/**
 * Purpose: observed counts from CSV text with the columns kind (line or stop), id (an id or name) and value
 * (weekday boardings). A header row is optional; rows that cannot be read are listed by number.
 */
export function parseCountsCsv(text: string): { counts: ObservedCount[]; errors: string[] } {
  const counts: ObservedCount[] = [];
  const bad: number[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    if (!raw.trim()) return;
    const [kind = "", id = "", value = ""] = csvFields(raw);
    const k = kind.toLowerCase();
    if (i === 0 && k === "kind") return;
    const v = Number(value.replace(/\s/g, ""));
    if ((k !== "line" && k !== "stop") || !id || value === "" || !Number.isFinite(v) || v < 0) {
      bad.push(i + 1);
      return;
    }
    counts.push({ kind: k, id, value: v });
  });
  const errors: string[] = [];
  if (bad.length)
    errors.push(
      tNow(bad.length > 10 ? "dem.csv.badMore" : "dem.csv.bad", {
        rows: bad.slice(0, 10).join(", "),
        more: bad.length - 10,
      }),
    );
  if (counts.length > MAX_COUNTS) {
    errors.push(tNow("dem.csv.capped", { max: MAX_COUNTS }));
    counts.length = MAX_COUNTS;
  }
  return { counts, errors };
}

/** Purpose: a stop name as the worker matches it (lower case, single spaces). */
const norm = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean).join(" ");

/**
 * Purpose: the boardings typed per stop in the Tables tab's model fit as stop counts (by name), leaving out the
 * stops a saved count already has, by its id (named through `stopNames`, id to name) or by its name.
 */
export function typedStopCounts(
  o: ObservedDoc | null | undefined,
  typed: Record<string, number> | null | undefined,
  stopNames: Record<string, string> = {},
): ObservedCount[] {
  const counted = new Set<string>();
  for (const c of o?.counts ?? [])
    if (c.kind === "stop") {
      counted.add(norm(c.id));
      const name = Object.hasOwn(stopNames, c.id) ? stopNames[c.id] : undefined;
      if (name) counted.add(norm(name));
    }
  return Object.entries(typed ?? {})
    .filter(([id, v]) => id && !counted.has(norm(id)) && Number.isFinite(v) && v >= 0)
    .map(([id, value]) => ({ kind: "stop", id, value }));
}

/**
 * Purpose: what a run calibrates to, from the saved observed data and the boardings typed per stop
 * (`typedStopCounts`): the shares when all four are given and add up to more than 0, the mean car trip when
 * above 0, and the counts, the saved ones first, at most `MAX_COUNTS`. Undefined when there is nothing.
 */
export function observedForRun(
  o: ObservedDoc | null | undefined,
  typed?: Record<string, number> | null,
  stopNames?: Record<string, string>,
): ObservedDemand | undefined {
  const out: ObservedDemand = {};
  const s = o?.shares ?? {};
  const shares = SHARE_MODES.map((m) => s[m]);
  if (shares.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) {
    const vals = shares as number[];
    if (vals.reduce((a, b) => a + b, 0) > 0)
      out.mode_shares = Object.fromEntries(SHARE_MODES.map((m, i) => [m, vals[i]])) as Record<Mode, number>;
  }
  if (o?.meanCarKm && o.meanCarKm > 0) out.mean_car_km = o.meanCarKm;
  const counts = [...(o?.counts ?? []), ...typedStopCounts(o, typed, stopNames)].slice(0, MAX_COUNTS);
  if (counts.length) out.counts = counts;
  return out.mode_shares || out.mean_car_km || out.counts ? out : undefined;
}
