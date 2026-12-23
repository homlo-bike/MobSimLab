import { useI18n } from "../../i18n/i18n";
import { AUTO_DEPOT, type FitProblem } from "../depots/model";
import { formatLength } from "./geojson";
import type { PanelActions } from "./LinePanel";
import { Section } from "./panelParts";
import { nearestTerminal } from "./summary";
import type { LineView } from "./types";

/**
 * Purpose: the depot runs section of the line panel: the depot the line uses (or Auto), why a depot does not
 * fit, the stops the runs from and to the depot start and end at with their lengths, and the depot's buttons.
 * Inputs: the line's view, the chosen run stops, the depot shown or not, the depot chosen and whether it was
 * chosen automatically, the project's depots with why one doesn't fit, the vehicle's length, and the panel's
 * actions. Output: the section.
 */
export function LineDepotRuns({
  view,
  depotStops,
  showDepot,
  depotId,
  depotAuto,
  depots,
  vehicleLengthM,
  actions: a,
}: {
  view: LineView;
  depotStops: { out?: number; in?: number };
  showDepot: boolean;
  depotId?: string | null;
  depotAuto?: boolean;
  depots?: { id: string; name: string; problem: FitProblem }[];
  vehicleLengthM?: number;
  actions: PanelActions;
}) {
  const { t } = useI18n();
  // "No slot fits" names the vehicle's length, so the planner sees why (a 13 m coach in 12 m slots).
  const fitText = (p: Exclude<FitProblem, null>) =>
    p === "depot.fit.size" && vehicleLengthM ? `${t(p)}: ${formatLength(vehicleLengthM)}` : t(p);
  const stops = view.points.filter((p) => p.kind !== "via");
  const name = (id: number | undefined) => {
    const p = view.points.find((q) => q.id === id);
    return p ? `${p.seq + 1} · ${p.name}` : "";
  };
  const trip = (kind: "pull_out" | "pull_in", stop: number | undefined) =>
    view.depot_trips.find((t) => t.kind === kind && t.stop === stop);
  const terminals = [...new Set(view.depot_trips.map((t) => t.stop))];
  const outStop = depotStops.out ?? nearestTerminal(view.depot_trips, "pull_out");
  const inStop = depotStops.in ?? nearestTerminal(view.depot_trips, "pull_in");
  return (
    <Section title={t("street.depotRuns")}>
      <p className="text-xs text-slate-600">{t("street.depotNote")}</p>
      <label className="flex items-center gap-2">
        <span className="w-20">{t("depot.line.depot")}</span>
        <select
          value={depotAuto ? AUTO_DEPOT : (depotId ?? "")}
          onChange={(e) => a.chooseDepot(e.target.value || null)}
          className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
        >
          <option value={AUTO_DEPOT}>
            {t("depot.line.auto")}
            {depotAuto && depotId ? `: ${(depots ?? []).find((d) => d.id === depotId)?.name ?? ""}` : ""}
          </option>
          <option value="">{t("depot.line.none")}</option>
          {(depots ?? []).map((d) => (
            <option key={d.id} value={d.id} disabled={d.problem !== null && d.id !== depotId}>
              {d.problem ? `${d.name} (${fitText(d.problem)})` : d.name}
            </option>
          ))}
        </select>
      </label>
      {depotId && (depots ?? []).find((d) => d.id === depotId)?.problem && (
        <p className="text-xs text-amber-700">
          {fitText((depots ?? []).find((d) => d.id === depotId)!.problem!)}
        </p>
      )}
      {depotId && !(depots ?? []).some((d) => d.id === depotId) && (
        <p className="text-xs text-amber-700">{t("depot.line.gone")}</p>
      )}
      {!(depots ?? []).length && <p className="text-xs text-slate-600">{t("depot.line.noDepots")}</p>}
      {!view.depot ? null : (
        <>
          {terminals.length === 0 && <p className="text-xs text-slate-600">{t("street.addStopsDepot")}</p>}
          {terminals.length > 0 &&
            (["pull_out", "pull_in"] as const).map((kind) => {
              const chosen = kind === "pull_out" ? outStop : inStop;
              const tr = trip(kind, chosen);
              return (
                <label key={kind} className="flex items-center gap-2">
                  <span className="w-20">
                    {kind === "pull_out" ? t("street.pullOut") : t("street.pullIn")}
                  </span>
                  <select
                    value={chosen}
                    onChange={(e) =>
                      a.setDepotStops({
                        ...depotStops,
                        [kind === "pull_out" ? "out" : "in"]: Number(e.target.value),
                      })
                    }
                    className="min-w-0 flex-1 rounded border border-slate-300 p-0.5"
                  >
                    {terminals.map((s) => (
                      <option key={s} value={s}>
                        {name(s)}
                      </option>
                    ))}
                  </select>
                  <span className={`font-mono text-xs ${tr?.status === "error" ? "text-red-700" : ""}`}>
                    {tr?.status === "ok" ? formatLength(tr.length_m) : t("street.noPath")}
                  </span>
                </label>
              );
            })}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={showDepot} onChange={(e) => a.setShowDepot(e.target.checked)} />
            {t("street.showDepot")}
          </label>
          {!depotId && (
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
                onClick={a.placeDepot}
              >
                {t("street.moveDepot")}
              </button>
              <button
                type="button"
                className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
                onClick={a.removeDepot}
              >
                {t("street.removeDepot")}
              </button>
            </div>
          )}
        </>
      )}
      {stops.length === 0 && view.depot && null}
    </Section>
  );
}
