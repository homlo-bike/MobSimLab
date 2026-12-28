// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useState } from "react";
import type { DemandResult } from "../features/demand/api";
import { type DemandRidership, demandRidership } from "../features/demand/ridership";
import {
  RIDERSHIP_PART,
  riderSimulations,
  type Simulation,
  type SimulationsApi,
} from "../features/sim-lab/api";

/** The riders of one full simulation, as the tabs read them. */
export interface SimulationRiders {
  id: string;
  finishedAt: string | null;
  result: DemandResult;
  ridership: DemandRidership;
}

/**
 * Purpose: the riders of the latest full simulation of the scenario shown with a Ridership step, so switching
 * scenario switches them (the server's tables take the base scenario's, `RunsService.latestRidership`).
 * Inputs: the project's saved simulations, the scenario shown, the simulations' server connection (null or
 * undefined while there is none) and the simulation chosen as the scenario's source in Sim Lab (absent: the
 * newest), which is read first.
 * Output: `riders`, null while none of those simulations (the chosen one, then the three newest) saved riders
 * that can be read (or while they download); `reading`, true until those simulations were read to the end, so a
 * reader can tell "no run" from "not read yet"; `chosen`, whether the riders are those of an older simulation
 * chosen as the source (not those of the newest, nor of an older one read because the newest saved none).
 * Side effects: downloads the simulations' `ridership-result` parts.
 */
export function useScenarioRiders(
  list: readonly Simulation[],
  scenario: string,
  api: Pick<SimulationsApi, "part"> | null | undefined,
  source?: string | null,
): { riders: SimulationRiders | null; reading: boolean; chosen: boolean } {
  const all = useMemo(() => riderSimulations(list, scenario), [list, scenario]);
  const newestId = all[0]?.id ?? null;
  const sims = useMemo(() => {
    const chosen = all.find((r) => r.id === source);
    return [...(chosen ? [chosen] : []), ...all.filter((r) => r !== chosen).slice(0, 3)].map((r) => ({
      id: r.id,
      finishedAt: r.finishedAt,
    }));
  }, [all, source]);
  const key = sims.map((r) => r.id).join(",");
  const [riders, setRiders] = useState<SimulationRiders | null>(null);
  // The simulations (their key) whose riders were last read to the end.
  const [readFor, setReadFor] = useState<string | null>(null);
  useEffect(() => {
    if (!sims.length || !api) {
      setRiders(null);
      setReadFor(key);
      return;
    }
    let alive = true;
    void (async () => {
      // The newest that saved its riders: one whose Ridership step could not run has none.
      for (const r of sims) {
        const found = await api.part<DemandResult>(r.id, RIDERSHIP_PART).catch(() => null);
        if (!alive) return;
        if (found?.transit && Array.isArray(found.zones)) {
          setRiders({
            id: r.id,
            finishedAt: r.finishedAt,
            result: found,
            ridership: demandRidership(r.id, r.finishedAt, found),
          });
          setReadFor(key);
          return;
        }
      }
      setRiders(null);
      setReadFor(key);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the simulations to read change
  }, [key, api]);
  // Only riders of a simulation of the scenario shown: right after a switch of scenario, the other scenario's
  // riders are not shown while the new ones download.
  const shown = riders && sims.some((r) => r.id === riders.id) ? riders : null;
  return {
    riders: shown,
    reading: !shown && readFor !== key,
    chosen: !!shown && shown.id === source && shown.id !== newestId,
  };
}
