// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from "react";
import { RIDERSHIP_PART, riderSimulations, type Simulation, type SimulationsApi } from "../sim-lab/api";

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
 * started; "out_of_date": some were; "unknown": the run is from before runs kept their record; "missing": the
 * scenario has no full simulation that saved riders; "reading": not known yet (the runs are being read).
 */
export type ScenarioRunState = "up_to_date" | "out_of_date" | "unknown" | "missing" | "reading";

/** The full simulation a scenario of the comparison reads, as its column shows it. */
export interface ScenarioRun {
  state: ScenarioRunState;
  /** The simulation; null when missing or reading. */
  id: string | null;
  finishedAt: string | null;
  /** Whether it is an older simulation chosen in Sim Lab as the scenario's source (not the newest). */
  chosen: boolean;
}

/**
 * Purpose: the full simulations a scenario may read, in the order the Tables and the server read them
 * (`useScenarioRiders`, API `RunsRead.latestRidership`): the one chosen in Sim Lab as its source, then the three
 * newest other finished full simulations of it with a Ridership step. The first of them that saved riders is the
 * one read. `chosen` is true only for a chosen run that is not the newest. Pure.
 */
export function scenarioRunCandidates(
  list: readonly Simulation[],
  scenario: string,
  source: string | null | undefined,
): { run: Simulation; chosen: boolean }[] {
  const all = riderSimulations(list, scenario);
  const picked = all.find((r) => r.id === source);
  return [
    ...(picked ? [{ run: picked, chosen: picked !== all[0] }] : []),
    ...all
      .filter((r) => r !== picked)
      .slice(0, 3)
      .map((run) => ({ run, chosen: false })),
  ];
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

/** What is read of a run: whether it saved riders, and the versions its record kept (when it has riders). */
interface RunFacts {
  riders: boolean;
  drawings: unknown;
}

/**
 * Purpose: for each scenario of the comparison, the full simulation it reads, when it finished, and whether the
 * project changed since it ran, so scenarios are compared run against run.
 * Inputs: the project's saved simulations; the project's scenarios (with the run chosen in Sim Lab as the source);
 * the simulations' server connection (null: nothing is read, so every scenario with runs stays "reading"); and
 * the version of each saved part now.
 * Output: the run of each scenario by id.
 * Side effects: reads each candidate run (`get`, whether it saved riders) and the record of the one read, once
 * per run; a read that failed is tried again when the runs change.
 */
export function useScenarioRuns(
  list: readonly Simulation[],
  scenarios: readonly { id: string; source?: string | null }[],
  api: Pick<SimulationsApi, "get" | "record"> | null | undefined,
  versionOf: (kind: string) => number | null,
): Record<string, ScenarioRun> {
  const picked = useMemo(
    () => scenarios.map((s) => ({ scenario: s.id, candidates: scenarioRunCandidates(list, s.id, s.source) })),
    [list, scenarios],
  );
  const key = picked.map((p) => `${p.scenario}:${p.candidates.map((c) => c.run.id).join("+")}`).join(",");
  const [facts, setFacts] = useState<Record<string, RunFacts>>({});
  useEffect(() => {
    if (!api) return;
    let alive = true;
    void (async () => {
      const got: Record<string, RunFacts> = {};
      for (const { candidates } of picked)
        for (const { run } of candidates) {
          const known = facts[run.id] ?? got[run.id];
          if (!known) {
            try {
              const detail = await api.get(run.id);
              const riders = !!detail.result?.parts?.includes(RIDERSHIP_PART);
              const record = riders ? ((await api.record(run.id)) as { drawings?: unknown } | null) : null;
              got[run.id] = { riders, drawings: record?.drawings ?? null };
            } catch {
              // Not kept: the scenario stays "reading" and is read again when the runs change.
              break;
            }
            if (!alive) return;
          }
          if ((facts[run.id] ?? got[run.id])!.riders) break;
        }
      if (alive && Object.keys(got).length) setFacts((had) => ({ ...had, ...got }));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read the runs not read yet when the runs change
  }, [key, api]);
  const versionsKey = RUN_INPUT_KINDS.map((k) => versionOf(k)).join(",");
  return useMemo(() => {
    const out: Record<string, ScenarioRun> = {};
    for (const { scenario, candidates } of picked) {
      let run: ScenarioRun = { state: "missing", id: null, finishedAt: null, chosen: false };
      for (const c of candidates) {
        const f = facts[c.run.id];
        if (!f) {
          run = { state: "reading", id: null, finishedAt: null, chosen: false };
          break;
        }
        if (!f.riders) continue;
        const changed = changedSinceRun(f.drawings, versionOf);
        run = {
          state: changed === null ? "unknown" : changed.length ? "out_of_date" : "up_to_date",
          id: c.run.id,
          finishedAt: c.run.finishedAt,
          chosen: c.chosen,
        };
        break;
      }
      out[scenario] = run;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `versionsKey` stands for the versions now
  }, [picked, facts, versionsKey]);
}
