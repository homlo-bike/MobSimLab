import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import type { MessageKey } from "../../i18n/messages";
import { RulerIcon } from "../../shell/icons";
import type { PreferencesDoc } from "../../workspace/preferences";
import { SectionHead } from "./DepotPanelParts";
import { depotFit, lineFleet, type linesOf, lineVehicle, ringArea } from "./model";
import type { DepotEngine, Report, SavedDepot, Sizing } from "./types";

// The depot editor's tables: capacity for each vehicle, the lines using the depot, and dynamic sizing.

/** Purpose: the slots, chargers and, for each vehicle, the slots needed, fitting and placed. */
export function DepotCapacity({ report }: { report: Report }) {
  const { t } = useI18n();
  return (
    <div>
      <h3 className="font-medium">{t("depot.capacity")}</h3>
      <p className="text-slate-600">
        {t("depot.capacitySummary", {
          parking: report.capacity.slots.parking,
          charging: report.capacity.slots.charging,
          reserve: report.capacity.slots.reserve,
          maintenance: report.capacity.slots.maintenance,
          chargers: report.capacity.chargers,
          kw: report.capacity.charger_power_kw,
        })}
      </p>
      {report.capacity.rows.length > 0 && (
        <table className="mt-1 w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500">
              <th className="font-normal">{t("depot.col.vehicle")}</th>
              <th className="text-right font-normal">{t("depot.col.needed")}</th>
              <th className="text-right font-normal">{t("depot.col.slots")}</th>
              <th className="text-right font-normal">{t("depot.col.placed")}</th>
            </tr>
          </thead>
          <tbody>
            {report.capacity.rows.map((r) => (
              <tr key={r.vehicle} className={r.placed < r.needed ? "text-red-700" : ""}>
                <td>
                  {r.name} ({r.length_m} m)
                </td>
                <td className="text-right font-mono">
                  {r.needed}
                  {r.charging_needed > 0 && ` (${r.charging_needed} ⚡)`}
                </td>
                <td className="text-right font-mono">
                  {r.fitting_slots}
                  {r.fitting_charging > 0 && ` (${r.fitting_charging} ⚡)`}
                </td>
                <td className="text-right font-mono">{r.placed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Purpose: the lines using the depot, each with its fleet or why it does not fit. */
export function DepotLines({
  selected,
  using,
  prefs,
}: {
  selected: SavedDepot;
  using: ReturnType<typeof linesOf>;
  prefs: PreferencesDoc["values"] | undefined;
}) {
  const { t } = useI18n();
  return (
    <div>
      <SectionHead title={t("depot.lines")} note={t("depot.linesNote")} />
      {using.length === 0 ? (
        <p className="text-slate-600">{t("depot.noLines")}</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-0.5">
          {using.map(({ line, index }) => {
            const problem = depotFit(selected, line);
            return (
              <li key={index} className="flex justify-between gap-2">
                <span className="min-w-0 truncate">{line.name || t("depot.lineN", { n: index + 1 })}</span>
                <span className={`shrink-0 ${problem ? "text-red-700" : "text-slate-500"}`}>
                  {problem
                    ? problem === "depot.fit.size"
                      ? `${t(problem)}: ${withUnit(lineVehicle(line).length_m, "m")}`
                      : t(problem)
                    : t("depot.vehiclesN", { n: lineFleet(line, prefs) })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Purpose: dynamic sizing: the area the fleet needs at each bay angle, what the outline holds, and Shrink. */
export function DepotSizing({
  engine,
  busy,
  size,
  sizing,
  vehicleName,
  selected,
  shrink,
}: {
  engine: DepotEngine | null;
  busy: MessageKey | null;
  size: () => void;
  sizing: Sizing | null;
  vehicleName: (key: string) => string;
  selected: SavedDepot;
  shrink: (area_m2: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      <SectionHead title={t("depot.sizing")} note={t("depot.sizingNote")} />
      <button
        type="button"
        className="btn mt-1 inline-flex min-h-10 items-center gap-1.5"
        disabled={!engine || busy !== null}
        onClick={size}
      >
        <RulerIcon size={18} />
        {t("depot.size")}
      </button>
      {sizing && (
        <div className="mt-1">
          <p className="text-slate-600">
            {t("depot.sizingFor", { n: sizing.fleet, vehicle: vehicleName(sizing.vehicle) })}
          </p>
          <table className="mt-1 w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500">
                <th className="font-normal">{t("depot.col.angle")}</th>
                <th className="text-right font-normal">{t("depot.col.area")}</th>
                <th className="text-right font-normal">{t("depot.col.rect")}</th>
                <th className="text-right font-normal">{t("depot.col.holds")}</th>
                <th>
                  <span className="sr-only">{t("depot.shrink")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {[90, 60, 45].map((angle) => {
                const f = sizing.footprints.find((x) => x.angle_deg === angle);
                const holds = sizing.holds.find((h) => h.angle_deg === angle);
                if (!f && !holds) return null;
                return (
                  <tr key={angle}>
                    <td>{angle}°</td>
                    <td className="text-right font-mono">
                      {f ? `${Math.round(f.area_m2).toLocaleString()} m²` : "–"}
                    </td>
                    <td className="text-right font-mono">
                      {f ? `${Math.round(f.width_m)} × ${withUnit(Math.round(f.depth_m), "m")}` : "–"}
                    </td>
                    <td className="text-right font-mono">{holds ? holds.vehicles : "–"}</td>
                    <td className="text-right">
                      {f && f.area_m2 < 0.98 * ringArea(selected.boundary) && (
                        <button
                          type="button"
                          className="btn min-h-8 px-2 text-xs"
                          disabled={busy !== null}
                          aria-label={t("depot.shrinkTo", { angle })}
                          onClick={() => shrink(f.area_m2)}
                        >
                          {t("depot.shrink")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
