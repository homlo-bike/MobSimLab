import { useEffect, useMemo, useState } from "react";
import { ConsoleBusy } from "../../shell/JobProgress";
import { card, fmtQty, num, td, th, Tile } from "../costs/CostTables";
import { useModeLabel } from "../schematic/common";
import { type Translate, useI18n } from "../../i18n/i18n";
import type { LineFact } from "../tables/lineFacts";
import type { PreferencesDoc } from "../../workspace/preferences";
import { loadWasmEnergy } from "./engine";
import { useEngineValue } from "../../shell/useEngineValue";
import { energyValues, GRID, ownValue } from "./params";
import type { EnergyEngine, EnergyEngineLoader, EnergyEstimate, EnergyLineInput } from "./types";
import { engineErrorText } from "../../i18n/engine";
import { ConsoleLine } from "../../shell/messageConsole";

const int = (v: number) => new Intl.NumberFormat("en").format(Math.round(v));
const compact = (v: number) =>
  new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v);
/** Purpose: kWh as MWh or GWh, in the language's unit format. */
const energyIn = (t: Translate) => (kwh: number) =>
  kwh >= 1e6 ? t("tbl.u.gwh", { v: fmtQty(kwh / 1e6) }) : t("tbl.u.mwh", { v: fmtQty(kwh / 1e3) });
/** Purpose: kg as tonnes, in the language's unit format. */
const tonnesIn = (t: Translate) => (kg: number) => t("tbl.u.t", { v: fmtQty(kg / 1000) });

/**
 * Purpose: the inputs of the energy calculation for the project's lines: each line's vehicle-km a year,
 * places per vehicle and its mode's `energy.*` values with the project's own values on top.
 */
export function energyInputs(
  facts: LineFact[],
  prefs: PreferencesDoc["values"] | undefined,
  countryGrid: number | null = null,
): EnergyLineInput[] {
  // The country's grid replaces the library's (European) value; a project value replaces both.
  const grid: Record<string, number> =
    countryGrid !== null && ownValue(GRID, "*", prefs) === undefined ? { [GRID]: countryGrid } : {};
  return facts.map((f) => ({
    id: f.id,
    name: f.name,
    mode: f.mode,
    vehicle_km: f.kmPerYear,
    places: f.placesPerVehicle,
    params: { ...energyValues(f.mode, prefs), ...grid },
  }));
}

/**
 * Purpose: the energy plugin's section of the Tables tab (calculation `energy_emissions`): electricity,
 * diesel and greenhouse gas emissions a year per line and for the network, from the same vehicle-km as
 * the service table and the cost tables, in the chosen language. The grid's emission intensity and the battery
 * bus share are set in Project preferences.
 * Side effects: loads the energy WebAssembly module.
 */
export function EnergySection({
  facts,
  preferences,
  loadEngine = loadWasmEnergy,
  onEstimate,
  countryGrid = null,
}: {
  facts: LineFact[];
  preferences: PreferencesDoc | null;
  /** Kept for callers: the grid and battery bus values are set in Project preferences → All parameters. */
  onPreferences?: (d: PreferencesDoc) => void;
  loadEngine?: EnergyEngineLoader;
  /** Told each new estimate (the multi-year run takes the energy a year from it). */
  onEstimate?: (e: EnergyEstimate | null) => void;
  /** The emission intensity of the project country's electricity and its year, when known. */
  countryGrid?: { kgPerKwh: number; year: number } | null;
}) {
  const { t: tr } = useI18n();
  const modeLabel = useModeLabel();
  const energy = energyIn(tr);
  const tonnes = tonnesIn(tr);
  const litres = (v: number | string) => tr("tbl.u.l", { v });
  const grams = (v: number | string) => tr("tbl.u.g", { v });
  const [engine, setEngine] = useState<EnergyEngine | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadEngine().then(
      (e) => alive && setEngine(e),
      (e) => alive && setError(engineErrorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [loadEngine]);

  const prefs = preferences?.values;
  const gridValue = countryGrid?.kgPerKwh ?? null;
  const inputs = useMemo(() => energyInputs(facts, prefs, gridValue), [facts, prefs, gridValue]);
  const result: EnergyEstimate | null = useEngineValue(
    () => (engine ? engine.estimate(inputs) : null),
    [engine, inputs],
    (e) => setError(engineErrorText(e)),
  );
  useEffect(() => onEstimate?.(result), [result, onEstimate]);

  const t = result?.total;
  const missing = [...new Set(result?.lines.flatMap((l) => l.missing) ?? [])];

  return (
    <section aria-labelledby="energy-title" className="mt-10">
      <h2 id="energy-title" className="text-xl font-semibold tracking-tight">
        {tr("nrg.title")}
      </h2>
      <p className="mt-1 max-w-3xl text-slate-600">{tr("nrg.intro")}</p>
      <ConsoleLine kind="error" source={tr("tab.tables")} text={error ? tr("nrg.error", { error }) : null} />
      {facts.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-5 text-slate-600">
          {tr("tbl.noLines")}
        </p>
      ) : !result || !t ? (
        <ConsoleBusy label={tr("nrg.title")} step={error ? null : tr("nrg.estimating")} />
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              title={tr("nrg.electricityYear")}
              value={energy(t.electricity_kwh)}
              sub={tr("nrg.electricitySub")}
            />
            <Tile
              title={tr("nrg.dieselYear")}
              value={litres(compact(t.diesel_l))}
              sub={tr("nrg.dieselSub", {
                energy: energy(t.diesel_l * (inputs[0]?.params["energy.diesel_kwh_per_l"] ?? 10)),
              })}
            />
            <Tile
              title={tr("nrg.emissionsYear")}
              value={tonnes(t.co2e_kg)}
              sub={tr("nrg.emissionsSub", {
                electric: tonnes(t.co2e_electric_kg),
                diesel: tonnes(t.co2e_diesel_kg),
              })}
            />
            <Tile
              title={tr("nrg.perPlaceKm")}
              value={t.place_km > 0 ? grams(fmtQty((t.co2e_kg * 1000) / t.place_km)) : "—"}
              sub={tr("nrg.perPlaceKmSub")}
            />
          </div>
          <section className={card} aria-label={tr("nrg.aria")}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th className={th}>{tr("tbl.line")}</th>
                    <th className={`${th} text-right`}>{tr("nrg.vehicleKm")}</th>
                    <th className={`${th} text-right`}>{tr("nrg.electric")}</th>
                    <th className={`${th} text-right`}>{tr("nrg.electricity")}</th>
                    <th className={`${th} text-right`}>{tr("nrg.diesel")}</th>
                    <th className={`${th} text-right`}>{tr("nrg.co2e")}</th>
                    <th className={`${th} text-right`}>{tr("nrg.perVehicleKm")}</th>
                    <th className={`${th} text-right`}>{tr("nrg.perPlaceKm")}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.lines.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100">
                      <td className={`${td} min-w-[9rem]`}>
                        <span className="font-medium">{l.name}</span>
                        <span className="block text-xs text-slate-500">{modeLabel(l.mode)}</span>
                      </td>
                      <td className={num}>{int(l.vehicle_km)}</td>
                      <td className={num}>{`${int(l.electric_share * 100)} %`}</td>
                      <td className={num}>{energy(l.electricity_kwh)}</td>
                      <td className={num}>{litres(int(l.diesel_l))}</td>
                      <td className={num}>{tonnes(l.co2e_kg)}</td>
                      <td className={num}>
                        {grams(int(l.g_per_vkm))}
                        <span className="block text-xs text-slate-500">
                          {tr("tbl.u.kwh", { v: fmtQty(l.kwh_per_vkm) })}
                        </span>
                      </td>
                      <td className={num}>
                        {l.g_per_place_km === null ? "—" : grams(fmtQty(l.g_per_place_km))}
                      </td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className={td}>{tr("nrg.allLines")}</td>
                    <td className={num}>{int(t.vehicle_km)}</td>
                    <td className={num}>
                      {t.vehicle_km > 0
                        ? `${int(
                            (result.lines.reduce((s, l) => s + l.vehicle_km * l.electric_share, 0) /
                              t.vehicle_km) *
                              100,
                          )} %`
                        : "—"}
                    </td>
                    <td className={num}>{energy(t.electricity_kwh)}</td>
                    <td className={num}>{litres(int(t.diesel_l))}</td>
                    <td className={num}>{tonnes(t.co2e_kg)}</td>
                    <td className={num}>
                      {t.vehicle_km > 0 ? grams(int((t.co2e_kg * 1000) / t.vehicle_km)) : "—"}
                    </td>
                    <td className={num}>
                      {t.place_km > 0 ? grams(fmtQty((t.co2e_kg * 1000) / t.place_km)) : "—"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ul className="mt-3 list-disc ps-5 text-xs text-slate-500">
              <li>{tr("nrg.note.rail")}</li>
              <li>{tr("nrg.note.diesel")}</li>
              <li>{tr("nrg.note.library")}</li>
              {countryGrid && (
                <li>
                  {tr("nrg.note.countryGrid", {
                    value: Math.round(countryGrid.kgPerKwh * 1000) / 1000,
                    year: countryGrid.year,
                  })}
                </li>
              )}
              {missing.length > 0 && <li>{tr("nrg.note.missing", { list: missing.join(", ") })}</li>}
            </ul>
          </section>
        </>
      )}
    </section>
  );
}
