/**
 * What a click on the replay map chose: a vehicle or a station, or a short list to choose from when it landed
 * on several vehicles (a busy terminus, coupled trains).
 */

/** The vehicle or station a replay pop-up is open on. */
export type ReplaySelection = { kind: "vehicle"; id: string } | { kind: "station"; id: string };

/** What a click does: open one pop-up, ask which of several, or (nothing under it) close what is open. */
export type ClickOutcome =
  | { kind: "select"; selection: ReplaySelection }
  | { kind: "choose"; choices: ReplaySelection[] }
  | { kind: "clear" };

/** Purpose: whether two selections are the same vehicle or station. */
export function sameSelection(a: ReplaySelection | null, b: ReplaySelection | null): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.id === b.id;
}

/**
 * Purpose: what a click on the replay map does, from everything under it (top first, repeats allowed: each
 * section of a train is picked on its own). A vehicle wins over the station it stands at; several vehicles are
 * listed to choose from, with the station under them last; several stations without a vehicle too.
 */
export function clickOutcome(hits: readonly ReplaySelection[]): ClickOutcome {
  const seen = new Set<string>();
  const unique = hits.filter((h) => {
    const key = `${h.kind}:${h.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const vehicles = unique.filter((h) => h.kind === "vehicle");
  const stations = unique.filter((h) => h.kind === "station");
  if (vehicles.length === 1) return { kind: "select", selection: vehicles[0]! };
  if (vehicles.length > 1) return { kind: "choose", choices: [...vehicles, ...stations] };
  if (stations.length === 1) return { kind: "select", selection: stations[0]! };
  if (stations.length > 1) return { kind: "choose", choices: stations };
  return { kind: "clear" };
}
