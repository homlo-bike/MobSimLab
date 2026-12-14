/**
 * The figures of a calendar run (ADR-0020), as the Sim Lab's simulations show them: each day type's day and each
 * year's or date's figures, with the weather's share.
 */
import { ConsoleBusy } from "../../shell/JobProgress";
import { useI18n } from "../../i18n/i18n";
import { verdictText } from "../capacity/capacityText";
import { isOpen } from "../capacity/server";
import type { Verdict } from "../capacity/types";
import { useDayTypeLabel } from "../../workspace/dayTypeLabel";
import { DAY_TYPES } from "../../workspace/calendar";
import type { CalendarRunDetail, RailDay } from "./api";
import { FIGURES, type Figure } from "./model";
import { VARIANTS, type Variant } from "./weather";
import { noteFinding, useEngineText } from "../../i18n/engine";
import { ConsoleLine } from "../../shell/messageConsole";

const FIGURE_LABEL = {
  vehicle_km: "calrun.fig.vehicle_km",
  vehicle_hours: "calrun.fig.vehicle_hours",
  passengers: "calrun.fig.passengers",
  energy_kwh: "calrun.fig.energy_kwh",
  operating_cost: "calrun.fig.operating_cost",
} as const satisfies Record<Figure, string>;

const VARIANT_LABEL = {
  hot: "calrun.variant.hot",
  very_hot: "calrun.variant.very_hot",
  cold: "calrun.variant.cold",
} as const satisfies Record<Variant, string>;

/** Purpose: a saved run: progress, then each day type's day and each period's figures. */
export function RunView({
  run,
}: {
  run: Pick<CalendarRunDetail, "status" | "error" | "result" | "progress" | "plan">;
}) {
  const { t, language } = useI18n();
  const tx = useEngineText();
  const dayLabel = useDayTypeLabel();
  const num = (v: number | null | undefined, digits = 0) =>
    v === null || v === undefined
      ? "–"
      : new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(v);
  const money = (v: number | null | undefined) =>
    v === null || v === undefined
      ? "–"
      : run.plan.currency
        ? new Intl.NumberFormat(language, {
            style: "currency",
            currency: run.plan.currency,
            notation: "compact",
            maximumFractionDigits: 1,
          }).format(v)
        : new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 }).format(v);
  const show = (f: Figure, v: number | null | undefined) =>
    f === "operating_cost"
      ? money(v)
      : f === "energy_kwh"
        ? num(v === null || v === undefined ? v : v / 1000)
        : num(v);
  const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)} %`);
  const r = run.result;
  const p = run.progress;
  const stepText = (x: Extract<NonNullable<typeof p>, { step: "day" }>) =>
    x.variant
      ? t("calrun.step.variant", {
          day: dayLabel(x.day_type),
          variant: t(VARIANT_LABEL[x.variant]),
          n: x.n,
          total: x.total,
        })
      : t("calrun.step.day", { day: dayLabel(x.day_type), n: x.n, total: x.total });
  const hhmm = (sec: number) =>
    `${String(Math.floor(sec / 3600) % 24).padStart(2, "0")}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}`;
  // The on-time share only counts lines with trips that ran (a line that ran none has nothing to be
  // late with), and says how many of the planned trips ran when some were left out (Damascus test).
  const punctOf = (rail: RailDay | undefined) => {
    const ran = rail?.lines.filter((l) => l.trips !== 0) ?? [];
    return ran.length ? Math.min(...ran.map((l) => l.disturbed_punctuality ?? l.punctuality ?? 1)) : null;
  };
  const ranOf = (rail: RailDay | undefined) => {
    const lines = rail?.lines ?? [];
    if (!lines.some((l) => (l.unplaced ?? 0) > 0) || lines.some((l) => typeof l.trips !== "number"))
      return null;
    const ran = lines.reduce((s, l) => s + (l.trips ?? 0), 0);
    const planned = ran + lines.reduce((s, l) => s + (l.unplaced ?? 0), 0);
    return t("calrun.ranOf", { ran: num(ran), planned: num(planned), share: pct(ran / planned) });
  };
  const punctCell = (rail: RailDay | undefined) => {
    const ran = ranOf(rail);
    return (
      <td className="py-1 text-end tabular-nums">
        {pct(punctOf(rail))}
        {ran && <span className="block text-xs text-amber-800">{ran}</span>}
      </td>
    );
  };
  if (run.error) return <ConsoleLine kind="error" source={t("tab.simulator")} text={run.error} />;
  if (!r)
    return (
      <ConsoleBusy
        label={t("calrun.title")}
        step={p && p.step === "day" ? stepText(p) : t("road.status.queued")}
      />
    );
  const totals = Object.fromEntries(
    FIGURES.map((f) => [
      f,
      r.periods.some((x) => x[f] === null) ? null : r.periods.reduce((s, x) => s + (x[f] ?? 0), 0),
    ]),
  ) as Record<Figure, number | null>;
  const verdict = r.run.verdict as Verdict | null;
  const withWeather = r.periods.some((x) => x.weather);
  const extraTotal = (k: "hvac_kwh" | "switch_heating_kwh") =>
    r.periods.reduce((s, x) => s + (x.extra?.[k] ?? 0), 0);
  return (
    <div className="space-y-4">
      <ConsoleBusy
        label={t("calrun.title")}
        step={isOpen(run) && p ? (p.step === "day" ? stepText(p) : t("calrun.step.expanding")) : null}
      />
      {verdict && (
        <p className="text-sm">
          <span className="font-semibold">{verdictText(verdict, t).title}</span>{" "}
          {verdictText(verdict, t).text}
        </p>
      )}
      <section>
        <h3 className="caps">{t("calrun.dayTypes")}</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[22rem] text-sm">
            <thead>
              <tr className="text-slate-500">
                <th scope="col" className="py-1 text-start font-medium">
                  {t("calrun.dayType")}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t("calrun.days")}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t("calrun.trains")}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t("calrun.punctuality")}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t("calrun.fig.passengers")}
                </th>
              </tr>
            </thead>
            <tbody>
              {DAY_TYPES.filter((dt) => r.day_types[dt]).flatMap((dt) => {
                const d = r.day_types[dt]!;
                const rows = [
                  <tr key={dt} className="border-t border-slate-100">
                    <th scope="row" className="py-1 text-start font-semibold">
                      {dayLabel(dt)}
                      {d.rail?.verdict && (
                        <span className="block text-xs font-normal text-slate-600">
                          {verdictText(d.rail.verdict as Verdict, t).title}
                        </span>
                      )}
                    </th>
                    <td className="py-1 text-end tabular-nums">{num(d.days, 1)}</td>
                    <td className="py-1 text-end tabular-nums">{num(d.rail?.vehicles)}</td>
                    {punctCell(d.rail)}
                    <td className="py-1 text-end tabular-nums">{num(d.per_day.passengers)}</td>
                  </tr>,
                ];
                for (const v of VARIANTS) {
                  const x = d.weather?.[v];
                  if (!x) continue;
                  const heat = v !== "cold" && x.rail?.from_s !== undefined && x.rail.to_s !== undefined;
                  rows.push(
                    <tr key={`${dt}.${v}`} className="text-slate-700">
                      <th scope="row" className="py-1 ps-4 text-start font-normal">
                        {t(VARIANT_LABEL[v])}
                        {heat && (
                          <span className="ms-1 text-xs text-slate-500">
                            {t("calrun.restricted", { from: hhmm(x.rail!.from_s!), to: hhmm(x.rail!.to_s!) })}
                          </span>
                        )}
                        {x.rail?.verdict && (
                          <span className="block text-xs text-slate-600">
                            {verdictText(x.rail.verdict as Verdict, t).title}
                          </span>
                        )}
                      </th>
                      <td className="py-1 text-end tabular-nums">{num(x.days, 1)}</td>
                      <td className="py-1 text-end tabular-nums">{num(x.rail?.vehicles)}</td>
                      {punctCell(x.rail)}
                      <td className="py-1 text-end tabular-nums" />
                    </tr>,
                  );
                }
                return rows;
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h3 className="caps">{t(r.mode === "years" ? "calrun.perYear" : "calrun.perDate")}</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="text-slate-500">
                <th scope="col" className="py-1 text-start font-medium">
                  {t(r.mode === "years" ? "cal.year" : "calrun.date")}
                </th>
                <th scope="col" className="py-1 text-end font-medium">
                  {t("calrun.days")}
                </th>
                {withWeather && (
                  <>
                    <th scope="col" className="py-1 text-end font-medium">
                      {t("calrun.hotAll")}
                    </th>
                    <th scope="col" className="py-1 text-end font-medium">
                      {t("calrun.variant.cold")}
                    </th>
                  </>
                )}
                {FIGURES.map((f) => (
                  <th key={f} scope="col" className="py-1 text-end font-medium">
                    {t(FIGURE_LABEL[f])}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.periods.map((x) => (
                <tr key={x.label} className="border-t border-slate-100">
                  <th scope="row" className="py-1 text-start font-semibold tabular-nums">
                    {x.label}
                    {r.mode !== "years" && (
                      <span className="block text-xs font-normal text-slate-500">
                        {DAY_TYPES.filter((dt) => x.counts[dt] > 0)
                          .map((dt) => dayLabel(dt))
                          .join(", ")}
                      </span>
                    )}
                  </th>
                  <td className="py-1 text-end tabular-nums">{num(x.days, 1)}</td>
                  {withWeather && (
                    <>
                      <td className="py-1 text-end tabular-nums">
                        {num(x.weather ? x.weather.hot + x.weather.very_hot : null, 1)}
                      </td>
                      <td className="py-1 text-end tabular-nums">{num(x.weather?.cold, 1)}</td>
                    </>
                  )}
                  {FIGURES.map((f) => (
                    <td key={f} className="py-1 text-end tabular-nums">
                      {show(f, x[f])}
                    </td>
                  ))}
                </tr>
              ))}
              {r.periods.length > 1 && (
                <tr className="border-t-2 border-slate-300 font-semibold">
                  <th scope="row" className="py-1 text-start">
                    {t("cal.total")}
                  </th>
                  <td className="py-1 text-end tabular-nums">
                    {num(
                      r.periods.reduce((s, x) => s + x.days, 0),
                      1,
                    )}
                  </td>
                  {withWeather && (
                    <>
                      <td className="py-1 text-end tabular-nums">
                        {num(
                          r.periods.reduce(
                            (s, x) => s + (x.weather ? x.weather.hot + x.weather.very_hot : 0),
                            0,
                          ),
                          1,
                        )}
                      </td>
                      <td className="py-1 text-end tabular-nums">
                        {num(
                          r.periods.reduce((s, x) => s + (x.weather?.cold ?? 0), 0),
                          1,
                        )}
                      </td>
                    </>
                  )}
                  {FIGURES.map((f) => (
                    <td key={f} className="py-1 text-end tabular-nums">
                      {show(f, totals[f])}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-600">{t("calrun.method")}</p>
        {withWeather && (
          <p className="mt-1 text-xs text-slate-600">
            {t("calrun.extraEnergy", {
              hvac: num(extraTotal("hvac_kwh") / 1000),
              switches: num(extraTotal("switch_heating_kwh") / 1000),
            })}{" "}
            {t("calrun.weatherMethod")}
          </p>
        )}
      </section>
      {r.notes.length > 0 && (
        <ul className="list-disc ps-5 text-xs text-slate-600">
          {r.notes.map((n, i) => (
            <li key={i}>{tx(noteFinding(n))}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
