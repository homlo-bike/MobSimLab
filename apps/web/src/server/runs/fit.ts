/**
 * The fit report on the server (batch 8): the Tables tab's comparison of the base scenario's full simulation with
 * what the planner observed (`features/fit/report.ts`), worked out from the project's saved data for an agent.
 */
import type { DemandResult } from "../../features/demand/api";
import { demandValue } from "../../features/demand/params";
import { type FitReport, type ObservedData, fitReport } from "../../features/fit/report";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { DemandRunIn, ProjectDocs } from "./engines";

/** Drawing kinds the fit report reads. */
export const FIT_DOCS = ["demand", "benefits", "preferences"] as const;

/** Purpose: whether a saved run's result is a demand result the report can read. */
function demandResult(run: DemandRunIn | null): DemandResult | null {
  const r = run?.status === "done" ? (run.result as Partial<DemandResult> | null) : null;
  return r?.transit && r.totals && Array.isArray(r.transit.lines) && r.transit.stops
    ? (r as DemandResult)
    : null;
}

/**
 * Purpose: the fit report of the project: the riders of its base scenario's full simulation (the one the Tables
 * read) against the demand drawing's observed data and the boardings typed per station.
 * Inputs: the drawings of `FIT_DOCS` and that run (null before one has run). Output: the report.
 */
export function fitReportBuilt(docs: ProjectDocs, demandRun: DemandRunIn | null): FitReport {
  const prefs = (docs.preferences ?? null) as PreferencesDoc | null;
  const observed = ((docs.demand as { observed?: ObservedData } | null)?.observed ??
    null) as ObservedData | null;
  const typed = (docs.benefits as { boardings?: Record<string, number> } | null)?.boardings ?? null;
  return fitReport(
    demandResult(demandRun),
    observed,
    typed,
    demandValue("demand.calibration.geh_hours", prefs),
  );
}
