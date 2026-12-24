/**
 * The other train types of a service line (a mixed fleet), under its train in the line's settings: each with its
 * units coupled and its number of trains. The line's own train runs the rest of the trains its timetable needs.
 */
import { useMemo, useRef } from "react";
import { useI18n } from "../../i18n/i18n";
import { fmtM } from "./modes";
import { accessRules } from "./platformAccess";
import { Problems } from "./TrainPicker";
import { checkOf, railInfra, trainFits } from "./trainFit";
import { MAX_LINE_TYPES, trainsOf, unitsOf } from "./lineFleet";
import { Num, Row } from "./panelControls";
import { fleetCounts, trainById } from "./serviceLines";
import type { CatalogueTrain, LineReport, Network, OtherVehicle, RailView, ServiceLine } from "./types";

const field = "rounded border border-slate-300 bg-slate-50 px-2 py-1";

/**
 * Purpose: the line's other train types, to add, change and remove.
 * Inputs: the railway and its build (for the gauge and power checks the line's train gets too), the line, its
 * change, the trains the line may run (the vehicle picker's list), its report when published (the trains of each
 * type in service) and the project's design values.
 */
export function OtherTrains({
  doc,
  view,
  line: l,
  set,
  trains,
  report,
  designValues,
}: {
  doc: Network;
  view: RailView;
  line: ServiceLine;
  set: (f: (l: ServiceLine) => ServiceLine) => void;
  trains: readonly CatalogueTrain[];
  report: LineReport | null;
  designValues: Readonly<Record<string, number>> | null;
}) {
  const { t } = useI18n();
  const others = useMemo(() => l.other_vehicles ?? [], [l.other_vehicles]);
  // The line's way along the tracks, as the train picker works it out: only again when the tracks or stops change.
  const { tracks, switches, stations, mode: docMode } = doc;
  const stops = l.stations;
  const infra = useMemo(
    () =>
      railInfra(
        { tracks, switches, stations, mode: docMode } as Network,
        { stations: stops } as ServiceLine,
        view,
      ),
    [tracks, switches, stations, docMode, stops, view],
  );
  // Each other type's gauge and power misfits (its platform length has its own check below the types).
  const misfits = useMemo(() => {
    const types = [...new Set(others.map((o) => o.vehicle))].flatMap((id) => {
      const tr = trainById(id);
      return tr ? [tr] : [];
    });
    const fits = trainFits(doc, l, types, infra, (m) => accessRules(designValues, m), view.stations);
    return new Map(
      fits.map((f) => [f.train.id, { ...f, reasons: f.reasons.filter((r) => checkOf(r) !== "length") }]),
    );
  }, [others, doc, l, infra, designValues, view.stations]);
  const change = (i: number, patch: Partial<OtherVehicle>) =>
    set((x) => ({
      ...x,
      other_vehicles: (x.other_vehicles ?? []).map((o, k) => (k === i ? { ...o, ...patch } : o)),
    }));
  // A key per row that stays with it while its type changes (a select changed by arrow keys keeps its focus) and
  // leaves with it when it is removed (the next row keeps its own typed numbers).
  const keys = useRef<number[]>([]);
  const nextKey = useRef(0);
  while (keys.current.length < others.length) keys.current.push(nextKey.current++);
  keys.current.length = others.length;
  const remove = (i: number) => {
    keys.current.splice(i, 1);
    removeRow(i);
  };
  const removeRow = (i: number) =>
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
  // In service after publishing: the report's count of each type, in the order of the line's fleet, while the type
  // there is still this one (not after the types were changed since).
  const inService = (i: number): number | null => {
    const f = report?.fleet;
    if (!f) return null;
    const listed = others.filter((o) => trainsOf(o.trains) > 0);
    const k = listed.indexOf(others[i]!);
    const got = k >= 0 ? f[k + 1] : undefined;
    return got && got.vehicle === others[i]!.vehicle ? got.trains : null;
  };
  return (
    <div className="space-y-1" data-testid="other-trains">
      <h4 className="text-xs font-medium text-slate-700">{t("rail.line.otherTrains")}</h4>
      <p className="text-xs text-slate-600">{t("rail.line.otherTrainsHint")}</p>
      <ul className="space-y-1">
        {others.map((o, i) => {
          const tr = trainById(o.vehicle);
          const name = tr?.name ?? o.vehicle;
          const running = inService(i);
          const misfit = misfits.get(o.vehicle);
          return (
            <li
              key={keys.current[i]}
              role="group"
              aria-label={name}
              className="space-y-1 rounded border border-slate-200 p-1.5"
            >
              <div className="flex items-center gap-1">
                <select
                  aria-label={t("rail.line.otherTrain", { n: i + 1 })}
                  value={o.vehicle}
                  onChange={(e) => change(i, { vehicle: e.target.value })}
                  className={`${field} min-w-0 flex-1 ${misfit?.reasons.length ? "border-red-400" : ""}`}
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
              {misfit && misfit.reasons.length > 0 && (
                <div className="text-xs" role="status">
                  <Problems t={t} fit={misfit} only="bad" />
                </div>
              )}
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
