import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { WasmMissingError, wasmDir } from "./wasm";

/**
 * The assumptions report of Project preferences, for the MCP tool `get_assumptions_report`. The report is the web
 * app's own code (apps/web/src/server/assumptionsReport.ts), bundled for Node into `<wasm dir>/assumptions-report`
 * by `vite build -c vite.report.config.ts`, so agents read the same report as the Preferences tab.
 */

/** One line of the report (apps/web/src/server/assumptionsReport.ts `ReportLine`). */
export interface ReportLine {
  param: string;
  label: string;
  group: string;
  unit: string;
  mode: string;
  traction?: string;
  value: number | string;
  library: [number, number, number] | string;
  changed: boolean;
  from_all_modes: boolean;
  preference_id: string;
  reason: string;
  basis: string | null;
  check: string | null;
  sources: { title: string; publisher: string; url: string }[];
  rationale: string | null;
  used_by: string[];
}

export interface ProjectReport {
  lines: ReportLine[];
  other: {
    currency: string | null;
    perUsd: number | null;
    vehiclesOff: string[];
    switchesOff: string[];
    turnouts: { mode: string; turnout: string; changed: boolean }[];
  };
}

type ReportModule = {
  projectReport: (
    preferences: unknown,
    modes: readonly string[],
    plugins?: readonly unknown[],
  ) => ProjectReport;
};

let loaded: Promise<ReportModule> | null = null;

/** Purpose: load the report bundle once. Throws `WasmMissingError` when it was not built. */
function load(): Promise<ReportModule> {
  const path = join(wasmDir(), "assumptions-report", "assumptions-report.mjs");
  if (!existsSync(path))
    throw new WasmMissingError(
      `The assumptions report module is missing (${path}). Build it with "pnpm --filter @mobsimlab/web build:report".`,
    );
  loaded ??= (import(pathToFileURL(path).href) as Promise<ReportModule>).catch((e: unknown) => {
    loaded = null;
    throw e;
  });
  return loaded;
}

/**
 * Purpose: the project's assumptions report.
 * Inputs: its preferences document (null when never saved), its modes, and its plugins as the API lists them.
 */
export async function assumptionsReport(
  preferences: unknown,
  modes: readonly string[],
  plugins: readonly unknown[],
): Promise<ProjectReport> {
  return (await load()).projectReport(preferences, modes, plugins);
}
