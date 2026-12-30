/**
 * The Tables tab's own settings for an agent: the cost tables' country, the fare tables' structure and values, the
 * benefit tables' formulas and own boardings, and the appraisal's own multi-criteria criteria and base scenario,
 * read and changed as each table's settings do (drawing kinds `costs`, `fares`, `benefits`, `appraisal`).
 */
import { FORMULAS, FORMULA_BY_ID, type BenefitsDoc, type FormulaId } from "../features/benefits/formulas";
import { formulaProblem } from "../features/benefits/formula";
import { FARE_PARAMS, STRUCTURES, type FareStructure, type FaresDoc } from "../features/fares/model";
import { BUILT_IN, type AppraisalDoc, type OwnCriterion } from "../features/appraisal/model";

export const TABLES = ["costs", "fares", "benefits", "appraisal"] as const;
export type TableKind = (typeof TABLES)[number];

/** Limits of the drawings' outlines (apps/api/src/projects/drawings.ts). */
const MAX_CRITERIA = 30;
const MAX_BOARDINGS = 20000;

export type TableAsk =
  | { action: "read" }
  | { action: "set"; table: "costs"; country: string | null }
  | {
      action: "set";
      table: "fares";
      structure?: FareStructure;
      /** Fare value by key (fare_values lists them); null: back to the library's. */
      values?: Record<string, number | null>;
    }
  | {
      action: "set";
      table: "benefits";
      /** Formula by id; null: back to the default. */
      formulas?: Record<string, string | null>;
      /** Weekday boardings by station or stop name; null: worked out again. */
      boardings?: Record<string, number | null>;
    }
  | {
      action: "set";
      table: "appraisal";
      /** Add or change an own criterion (by id); scores by line name. */
      criteria?: (Partial<OwnCriterion> & { id?: string })[];
      remove_criteria?: string[];
      /** The saved scenario the crowding and reliability benefits compare with; null for none. */
      base?: string | null;
    };

export interface TableDocs {
  costs: { country?: string | null } | null;
  fares: FaresDoc | null;
  benefits: BenefitsDoc | null;
  appraisal: AppraisalDoc | null;
}

/** Purpose: the four tables' settings as an agent reads them. */
export function readTables(d: TableDocs) {
  return {
    costs: { country: d.costs?.country ?? null },
    fares: {
      structure: d.fares?.structure ?? null,
      values: d.fares?.values ?? {},
      fare_values: Object.entries(FARE_PARAMS).map(([key, p]) => ({
        key,
        label: p.label,
        unit: p.unit,
        library: p.values,
      })),
    },
    benefits: {
      formulas: FORMULAS.map((f) => ({
        id: f.id,
        label: f.label,
        per: f.per,
        unit: f.unit,
        default: f.default,
        own: d.benefits?.formulas?.[f.id] ?? null,
        vars: f.vars.map((v) => ({ name: v.name, label: v.label, ...(v.param ? { param: v.param } : {}) })),
      })),
      boardings: d.benefits?.boardings ?? {},
    },
    appraisal: {
      built_in_criteria: BUILT_IN,
      criteria: d.appraisal?.criteria ?? [],
      base: d.appraisal?.base ?? null,
    },
  };
}

/**
 * Purpose: carry out an agent's Tables settings step. Output: the table's kind and document to save (null for a
 * read), and the four tables' settings as they are now. Throws with a message for the agent.
 */
export function tableChange(d: TableDocs, ask: TableAsk) {
  if (ask.action === "read") return { kind: null, doc: null, ...readTables(d) };
  let kind: TableKind;
  let doc: unknown;
  if (ask.table === "costs") {
    if (ask.country !== null && !/^[A-Z]{3}$/.test(ask.country))
      throw new Error("country is an ISO 3166-1 alpha-3 code such as CHE, or null for the project's own");
    kind = "costs";
    doc = { ...(d.costs ?? {}), country: ask.country };
  } else if (ask.table === "fares") {
    const next: FaresDoc = { ...(d.fares ?? {}), values: { ...(d.fares?.values ?? {}) } };
    if (ask.structure !== undefined) {
      if (!STRUCTURES.includes(ask.structure)) throw new Error(`structure is ${STRUCTURES.join(", ")}`);
      next.structure = ask.structure;
    }
    for (const [k, v] of Object.entries(ask.values ?? {})) {
      if (!Object.hasOwn(FARE_PARAMS, k))
        throw new Error(`no fare value ${k}; read_table_settings lists them`);
      if (v === null) delete next.values![k];
      else if (!Number.isFinite(v)) throw new Error(`${k} must be a number`);
      else next.values![k] = v;
    }
    if (ask.structure === undefined && !ask.values) throw new Error("nothing to change");
    kind = "fares";
    doc = next;
  } else if (ask.table === "benefits") {
    const next: BenefitsDoc = {
      ...(d.benefits ?? {}),
      formulas: { ...(d.benefits?.formulas ?? {}) },
      boardings: { ...(d.benefits?.boardings ?? {}) },
    };
    for (const [id, src] of Object.entries(ask.formulas ?? {})) {
      const def = FORMULA_BY_ID[id as FormulaId];
      if (!def) throw new Error(`no formula ${id}; the formulas are ${FORMULAS.map((f) => f.id).join(", ")}`);
      if (src === null) {
        delete next.formulas![id as FormulaId];
        continue;
      }
      const problem = formulaProblem(
        src,
        def.vars.map((v) => v.name),
      );
      if (problem) throw new Error(`${id}: ${problem}`);
      next.formulas![id as FormulaId] = src;
    }
    for (const [name, v] of Object.entries(ask.boardings ?? {})) {
      if (v === null) delete next.boardings![name];
      else if (!(Number.isFinite(v) && v >= 0 && v <= 10_000_000))
        throw new Error("boardings are 0 to 10 000 000 a weekday");
      else next.boardings![name] = v;
    }
    if (Object.keys(next.boardings!).length > MAX_BOARDINGS)
      throw new Error(`at most ${MAX_BOARDINGS} stations and stops have own boardings`);
    if (!ask.formulas && !ask.boardings) throw new Error("nothing to change");
    kind = "benefits";
    doc = next;
  } else {
    let criteria = [...(d.appraisal?.criteria ?? [])];
    for (const id of ask.remove_criteria ?? []) {
      if (!criteria.some((c) => c.id === id)) throw new Error(`no own criterion ${id}`);
      criteria = criteria.filter((c) => c.id !== id);
    }
    for (const c of ask.criteria ?? []) {
      const at = c.id ? criteria.findIndex((x) => x.id === c.id) : -1;
      if (c.id && at < 0 && BUILT_IN.some((b) => b.id === c.id))
        throw new Error(
          `${c.id} is a built-in criterion; its weight is a project value (set_project_values)`,
        );
      const base: OwnCriterion =
        at >= 0
          ? criteria[at]!
          : {
              id: c.id ?? `own-${Date.now().toString(36)}-${criteria.length}`,
              name: "",
              weight: 1,
              higher: true,
              scores: {},
            };
      const next: OwnCriterion = {
        ...base,
        ...(c.name !== undefined ? { name: c.name } : {}),
        ...(c.weight !== undefined ? { weight: c.weight } : {}),
        ...(c.higher !== undefined ? { higher: c.higher } : {}),
        ...(c.scores ? { scores: { ...base.scores, ...c.scores } } : {}),
      };
      if (!next.name.trim()) throw new Error("a criterion needs a name");
      if (!(next.weight >= 0)) throw new Error("a criterion's weight is 0 or more");
      if (at >= 0) criteria[at] = next;
      else criteria.push(next);
    }
    if (criteria.length > MAX_CRITERIA) throw new Error(`at most ${MAX_CRITERIA} own criteria`);
    if (!ask.criteria && !ask.remove_criteria && ask.base === undefined) throw new Error("nothing to change");
    kind = "appraisal";
    doc = {
      ...(d.appraisal ?? {}),
      criteria,
      ...(ask.base !== undefined ? { base: ask.base } : {}),
    };
  }
  return { kind, doc, ...readTables({ ...d, [kind]: doc }) };
}
