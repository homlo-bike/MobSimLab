/**
 * The other train types of a service line (a mixed fleet), under its train in the line's settings: each with its
 * units coupled and its number of trains. The line's own train runs the rest of the trains its timetable needs.
 */
import { useI18n } from "../../i18n/i18n";
import { fmtM } from "./modes";
import { MAX_LINE_TYPES, trainsOf, unitsOf } from "./lineFleet";
import { Num, Row } from "./panelControls";
import { fleetCounts, trainById } from "./serviceLines";
import type { CatalogueTrain, LineReport, OtherVehicle, ServiceLine } from "./types";

const field = "rounded border border-slate-300 bg-slate-50 px-2 py-1";

/**
 * Purpose: the line's other train types, to add, change and remove.
 * Inputs: the line, its change, the trains the line may run (the vehicle picker's list), and its report when
 * published (the trains of each type in service).
 */
export function OtherTrains({
  line: l,
  set,
  trains,
  report,
}: {
  line: ServiceLine;
  set: (f: (l: ServiceLine) => ServiceLine) => void;
  trains: readonly CatalogueTrain[];
  report: LineReport | null;
}) {
  const { t } = useI18n();
  const others = l.other_vehicles ?? [];
  const change = (i: number, patch: Partial<OtherVehicle>) =>
    set((x) => ({
      ...x,
      other_vehicles: (x.other_vehicles ?? []).map((o, k) => (k === i ? { ...o, ...patch } : o)),
    }));
  const remove = (i: number) =>
    set((x) => {
      const rest = (x.other_vehicles ?? []).filter((_, k) => k !== i);
      const out: ServiceLine = { ...x, other_vehicles: rest };
      if (!rest.length) delete out.other_vehicles;
      return out;
    });
  const add = () =>
    set((x) => {
      const used = new Set([x.vehicle, ...(x.other_vehicles ?? []).map((o) => o.vehicle)]);
      const next = trains.find((tr) => !used.has(tr.id)) ?? trains[0];
      if (!next) return x;
      return {
        ...x,
        other_vehicles: [...(x.other_vehicles ?? []), { vehicle: next.id, units: 1, trains: 1 }],
      };
    });
  // In service after publishing: the report's count of each type, in the order of the line's fleet.
  const inService = (i: number): number | null => {
    const f = report?.fleet;
    if (!f) return null;
    const listed = others.filter((o) => trainsOf(o.trains) > 0);
    const k = listed.indexOf(others[i]!);
    return k >= 0 ? (f[k + 1]?.trains ?? null) : null;
  };
  return (
    <div className="space-y-1" data-testid="other-trains">
      {others.length > 0 && (
        <>
          <p className="text-xs font-medium text-slate-700">{t("rail.line.otherTrains")}</p>
          <p className="text-xs text-slate-600">{t("rail.line.otherTrainsHint")}</p>
        </>
      )}
      <ul className="space-y-1">
        {others.map((o, i) => {
          const tr = trainById(o.vehicle);
          const name = tr?.name ?? o.vehicle;
          const running = inService(i);
          return (
            <li key={i} className="space-y-1 rounded border border-slate-200 p-1.5">
              <div className="flex items-center gap-1">
                <select
                  aria-label={t("rail.line.otherTrain", { n: i + 1 })}
                  value={o.vehicle}
                  onChange={(e) => change(i, { vehicle: e.target.value })}
                  className={`${field} min-w-0 flex-1`}
                >
                  {/* A type not offered (turned off, of another mode or unknown) is still shown as chosen. */}
                  {!trains.some((x) => x.id === o.vehicle) && (
                    <option value={o.vehicle}>{tr?.name ?? o.vehicle}</option>
                  )}
                  {trains.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label={t("rail.line.removeOtherTrain", { name })}
                  title={t("rail.line.removeOtherTrain", { name })}
                  onClick={() => remove(i)}
                  className="min-h-7 min-w-7 rounded px-1 text-red-700 hover:bg-red-50"
                >
                  ×
                </button>
              </div>
              <Row label={t("rail.line.otherTrainCount")}>
                <Num
                  label={t("rail.line.otherTrainCount")}
                  unit=""
                  min={1}
                  value={trainsOf(o.trains) || 1}
                  onChange={(v) => change(i, { trains: Math.max(1, Math.min(500, Math.round(v))) })}
                />
              </Row>
              <Row label={t("rail.line.units")}>
                <Num
                  label={t("rail.line.units")}
                  unit=""
                  min={1}
                  value={unitsOf(o.units)}
                  onChange={(v) => change(i, { units: Math.max(1, Math.min(4, Math.round(v))) })}
                />
              </Row>
              {tr && (
                <p className="text-xs text-slate-600">
                  {t("rail.line.trainFacts", {
                    length: fmtM(tr.length_m * unitsOf(o.units)),
                    speed: Math.round(tr.top_speed_kmh),
                    places: Math.round(tr.capacity * unitsOf(o.units)),
                  })}
                  {running !== null && running < trainsOf(o.trains)
                    ? ` · ${t("rail.line.otherTrainFewer", { count: running })}`
                    : ""}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {others.length < MAX_LINE_TYPES - 1 && trains.length > 0 && (
        <button
          type="button"
          onClick={add}
          className="min-h-7 rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-50"
        >
          {t("rail.line.addOtherTrain")}
        </button>
      )}
    </div>
  );
}

/**
 * Purpose: a mixed fleet's trains in service by type, for the line's report: " (6 × Citadis 302, 3 × Avenio)";
 * empty for a line of one type or a report from before mixed fleets.
 */
export function trainsByType(l: ServiceLine, report: Pick<LineReport, "trains" | "fleet">): string {
  if (!report.fleet || report.fleet.length < 2) return "";
  return ` (${fleetCounts(l, report)
    .map((f) => `${f.count} × ${f.train.name}`)
    .join(", ")})`;
}
