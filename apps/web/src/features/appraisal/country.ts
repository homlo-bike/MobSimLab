/**
 * What the appraisal fits to the project's country (ADR-0045): the API reads GDP per head at PPP, road deaths,
 * consumption and income shares from the World Bank and the grid's emission intensity from Our World in Data
 * (apps/api/src/economy, `GET /api/economy/appraisal`).
 */
import { useEffect, useState } from "react";
import { withProjectFacts } from "../../geodata/projectData";
import type { AppraisalFacts } from "./inputs";

const cache = new Map<string, Promise<AppraisalFacts>>();

/**
 * Purpose: a country's appraisal facts, kept for the session (and for the project by the API).
 * Inputs: ISO alpha-2 or alpha-3 code. Output: the facts; rejects when the API cannot answer.
 */
export function fetchAppraisalFacts(
  code: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): Promise<AppraisalFacts> {
  const path = withProjectFacts(`/api/economy/appraisal?code=${encodeURIComponent(code)}`);
  const hit = cache.get(path);
  if (hit) return hit;
  const p = fetchImpl(path, { credentials: "same-origin" }).then(async (res) => {
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return (await res.json()) as AppraisalFacts;
  });
  p.catch(() => cache.delete(path));
  cache.set(path, p);
  return p;
}

/**
 * Purpose: the appraisal facts of the project's country, or null while they load, without a country, or
 * when the API cannot answer (the appraisal then keeps the European values and the library's grid).
 * Side effects: one request per country and session.
 */
export function useAppraisalFacts(code: string | null): AppraisalFacts | null {
  const [facts, setFacts] = useState<{ code: string; facts: AppraisalFacts } | null>(null);
  useEffect(() => {
    if (!code) return;
    let live = true;
    fetchAppraisalFacts(code).then(
      (f) => live && setFacts({ code, facts: f }),
      () => live && setFacts(null),
    );
    return () => {
      live = false;
    };
  }, [code]);
  return code && facts?.code === code ? facts.facts : null;
}
