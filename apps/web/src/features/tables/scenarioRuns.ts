// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from "react";
import { riderSimulations, type Simulation, type SimulationsApi } from "../sim-lab/api";

/**
 * Saved parts whose change makes a scenario's run out of date for the comparison, as the server's scenario
 * comparison counts them (apps/api/src/simulation/project-runs/tables.ts `RUN_INPUT_DOCS`): what the tables
 * read, without the list of scenarios (choosing a run as the source saves it) and the published timetable (made
 * from the railway, which is checked itself).
 */
export const RUN_INPUT_KINDS = [
  "railway",
  "street-lines",
  "plugin-lines",
  "preferences",
  "fleet",
  "regions",
  "costs",
  "benefits",
  "demand",
] as const;

/**
 * Whether a scenario's run is still up to date: "up_to_date": none of `RUN_INPUT_KINDS` was saved since the run
 * started; "out_of_date": some were; "unknown": the run is from before runs kept their record, or its record could
 * not be read; "missing": the scenario has no full simulation with Ridership.
 */
export type ScenarioRunState = "up_to_date" | "out_of_date" | "unknown" | "missing";

/** The full simulation a scenario of the comparison reads, as its column shows it. */
export interface ScenarioRun {
  state: ScenarioRunState;
  /** The simulation; null when missing. */
  id: string | null;
  finishedAt: string | null;
  /** Whether it is an older simulation chosen in Sim Lab as the scenario's source (not the newest). */
  chosen: boolean;
}

/**
 * Purpose: the full simulation a scenario reads, as the Tables read it when the scenario is shown
 * (`useScenarioRiders`): the one chosen in Sim Lab as its source, else the newest finished full simulation of it
 * with a Ridership step. Null when it has none. Pure.
 */
export function scenarioRunOf(
  list: readonly Simulation[],
  scenario: string,
  source: string | null | undefined,
): { run: Simulation; chosen: boolean } | null {
  const all = riderSimulations(list, scenario);
  const picked = all.find((r) => r.id === source);
  if (picked) return { run: picked, chosen: picked !== all[0] };
  return all[0] ? { run: all[0], chosen: false } : null;
}

/**
 * Purpose: the kinds of `RUN_INPUT_KINDS` whose version now differs from the one the run record kept (a part
 * saved first since, or deleted since, counts too), as the server's `changedSinceRun`. Null when the record kept
 * no versions. Pure.
 */
export function changedSinceRun(
  recorded: unknown,
  versionOf: (kind: string) => number | null,
): string[] | null {
  if (!Array.isArray(recorded)) return null;
  const was = new Map<string, number>();
  for (const d of recorded as { kind?: unknown; version?: unknown }[])
    if (typeof d?.kind === "string" && typeof d.version === "number") was.set(d.kind, d.version);
  return RUN_INPUT_KINDS.filter((k) => (versionOf(k) ?? null) !== (was.get(k) ?? null));
}

/**
 * Purpose: for each scenario of the comparison, the full simulation it reads, when it finished, and whether the
 * project changed since it ran, so scenarios are compared run against run.
 * Inputs: the project's saved simulations; the project's scenarios (with the run chosen in Sim Lab as the source);
 * the simulations' server connection (null: the records are not read, so every run is "unknown"); and the version
 * of each saved part now.
 * Output: the run of each scenario by id.
 * Side effects: reads the record of each scenario's run once (records are kept by run id).
 */
export function useScenarioRuns(
  list: readonly Simulation[],
  scenarios: readonly { id: string; source?: string | null }[],
  api: Pick<SimulationsApi, "record"> | null | undefined,
  versionOf: (kind: string) => number | null,
): Record<string, ScenarioRun> {
  const picked = useMemo(
    () => scenarios.map((s) => ({ scenario: s.id, found: scenarioRunOf(list, s.id, s.source) })),
    [list, scenarios],
  );
  const ids = picked.flatMap((p) => (p.found ? [p.found.run.id] : []));
  const idsKey = ids.join(",");
  // The versions each run's record kept, by run id: null when it kept none or could not be read.
  const [records, setRecords] = useState<Record<string, unknown>>({});
  useEffect(() => {
    if (!api) return;
    const missing = ids.filter((id) => !(id in records));
    if (!missing.length) return;
    let alive = true;
    void (async () => {
      const got: Record<string, unknown> = {};
      for (const id of missing) {
        const r = (await api.record(id).catch(() => null)) as { drawings?: unknown } | null;
        if (!alive) return;
        got[id] = r?.drawings ?? null;
      }
      setRecords((had) => ({ ...had, ...got }));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read the records of runs not read yet
  }, [idsKey, api]);
  const versionsKey = RUN_INPUT_KINDS.map((k) => versionOf(k)).join(",");
  return useMemo(() => {
    const out: Record<string, ScenarioRun> = {};
    for (const { scenario, found } of picked) {
      if (!found) {
        out[scenario] = { state: "missing", id: null, finishedAt: null, chosen: false };
        continue;
      }
      const changed = changedSinceRun(records[found.run.id], versionOf);
      out[scenario] = {
        state: changed === null ? "unknown" : changed.length ? "out_of_date" : "up_to_date",
        id: found.run.id,
        finishedAt: found.run.finishedAt,
        chosen: found.chosen,
      };
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `versionsKey` stands for the versions now
  }, [picked, records, versionsKey]);
}
