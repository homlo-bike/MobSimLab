import { type ReactNode, useId, useState } from "react";
import { useI18n, withNodes } from "../i18n/i18n";
import { CURRENCY_CODES } from "../features/costs/currencies";
import { type CurrencyState, RATE_PREF, withCurrency } from "../features/costs/currency";
import type { CostsDoc } from "../features/costs/CostTables";
import { countryName, type IndicatorValue, PRICE_PREFS, pricesFrom } from "../features/costs/economy";
import { libraryValue } from "../features/costs/params";
import type { CountryEconomyState } from "../features/costs/useCountryEconomy";
import { type PreferencesDoc, prefValue, withPref } from "./preferences";
import { ReasonField } from "./ReasonField";

const BASE_YEAR = libraryValue("cost.price_base_year", "*")[1];

const sig = (v: number) => String(Number(v.toPrecision(6)));

/**
 * Purpose: Project preferences → Country and prices: the country the costs are priced in, the
 * conversion of the cost library's base-year dollars to that country's prices (PPP, exchange rate, price rise),
 * and the currency all money in the project is shown in. Each value is the World Bank's unless the project
 * enters its own.
 */
export function PricesSection({
  economy,
  costs,
  onCosts,
  currency,
  preferences,
  editable,
  onPreferences,
}: {
  /** The country the prices follow and its World Bank figures. */
  economy: CountryEconomyState;
  /** The cost tables' settings: the country chosen for the prices. */
  costs: CostsDoc | null;
  /** Told about a new country for the prices; absent, the country cannot be changed. */
  onCosts?: (doc: CostsDoc) => void;
  /** The project's currency and its exchange rate. */
  currency: CurrencyState;
  preferences: PreferencesDoc | null;
  editable: boolean;
  onPreferences: (doc: PreferencesDoc) => void;
}) {
  const { t, language } = useI18n();
  const { econ, error, countries, code } = economy;
  const prices = pricesFrom(econ, preferences?.values);
  const cur = prices.currency ?? t("cost.localCurrency");
  const iso3 = econ?.country.iso3 ?? code ?? "";
  const setPref = (id: string, v: number | null) => onPreferences(withPref(preferences, id, v));
  const wbText = (v: IndicatorValue | null | undefined) =>
    v ? t("prefs.worldBankValue", { year: v.year, value: sig(v.value) }) : t("prefs.worldBankNone");
  // The World Bank's PPP or exchange rate made consistent by the server (SYR-B7): which row, and why (in English).
  const adjusted = econ?.adjusted;
  const adjustedRow = !adjusted ? null : adjusted.startsWith("The official exchange rate") ? "fx" : "ppp";
  const wbAdjusted = (v: IndicatorValue | null | undefined) =>
    v ? t("prefs.worldBankAdjusted", { year: v.year, value: sig(v.value) }) : t("prefs.worldBankNone");
  const base = econ?.usDeflator.base;
  const latest = econ?.usDeflator.latest;
  const rise = base && latest ? { year: latest.year, value: latest.value / base.value } : null;
  const chosen = currency.chosen;
  // A rate saved for the project's currency before it took the country's exchange rate (no longer used).
  const oldRate = prefValue(preferences, RATE_PREF);
  const names = currencyNames(language);
  const nameOf = (c: string) => {
    const n = names?.of(c);
    return n && n !== c ? `${c} · ${n}` : c;
  };
  return (
    <section
      aria-labelledby="pp-prices"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
    >
      <h2 id="pp-prices" className="caps m-0">
        {t("cost.prices")}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{t("cost.pricesIntro", { year: BASE_YEAR })}</p>
      <label className="mt-4 mb-1.5 block font-semibold" htmlFor="pp-prices-country">
        {t("prefs.pricesCountry")}
      </label>
      <div className="field">
        <select
          id="pp-prices-country"
          value={iso3}
          disabled={!editable || !onCosts}
          aria-describedby={!costs?.country && econ ? "pp-prices-country-hint" : undefined}
          onChange={(e) => onCosts?.({ ...(costs ?? {}), country: e.target.value || null })}
        >
          <option value="">{t("cost.fromLocation")}</option>
          {econ && !countries.some((c) => c.iso3 === econ.country.iso3) && (
            <option value={econ.country.iso3}>{countryName(econ.country, language)}</option>
          )}
          {countries
            .map((c) => ({ iso3: c.iso3, name: countryName(c, language) }))
            .sort((a, b) => a.name.localeCompare(b.name, language))
            .map((c) => (
              <option key={c.iso3} value={c.iso3}>
                {c.name}
              </option>
            ))}
        </select>
      </div>
      {!costs?.country && econ && (
        <p id="pp-prices-country-hint" className="mt-1 text-sm text-slate-500">
          {t("cost.foundAtLocation")}
        </p>
      )}
      {/* Said here, not in the console: the Tables tab already sends it there, and the section may be hidden. */}
      {error && (
        <p className="mt-2 text-sm text-amber-800">{t("cost.wbError", { error, year: BASE_YEAR })}</p>
      )}
      {!econ && !error && !code && (
        <p className="mt-2 text-sm text-slate-600">{t("cost.noPlace", { year: BASE_YEAR })}</p>
      )}
      <div className="mt-2">
        <ValueRow
          label={t("cost.pppRow", { currency: cur })}
          own={prefValue(preferences, PRICE_PREFS.ppp)}
          inUse={prices.ppp}
          worldBank={adjustedRow === "ppp" ? wbAdjusted(econ?.ppp) : wbText(econ?.ppp)}
          editable={editable}
          onCommit={(v) => setPref(PRICE_PREFS.ppp, v)}
        />
        <ValueRow
          label={t("cost.fxRow", { currency: cur })}
          own={prefValue(preferences, PRICE_PREFS.fx)}
          inUse={prices.fx}
          worldBank={adjustedRow === "fx" ? wbAdjusted(econ?.fx) : wbText(econ?.fx)}
          editable={editable}
          onCommit={(v) => setPref(PRICE_PREFS.fx, v)}
        />
        <ValueRow
          label={
            latest
              ? t("cost.riseRowTo", { year: BASE_YEAR, latest: latest.year })
              : t("cost.riseRow", { year: BASE_YEAR })
          }
          own={prefValue(preferences, PRICE_PREFS.escalation)}
          inUse={prices.escalation}
          worldBank={wbText(rise)}
          editable={editable}
          onCommit={(v) => setPref(PRICE_PREFS.escalation, v)}
        />
      </div>
      {adjusted && (
        <p lang="en" className="mt-3 text-sm text-slate-500">
          {adjusted}
        </p>
      )}
      <p className="mt-3 text-sm text-slate-500">
        {withNodes(t("cost.source"), {
          link: (
            <a href="https://data.worldbank.org/" target="_blank" rel="noreferrer">
              {t("cost.wdi")}
            </a>
          ),
        })}
      </p>

      <h3 className="caps mt-6 mb-0 border-t border-slate-200 pt-5">{t("prefs.currencyTitle")}</h3>
      <p className="mt-1 text-sm text-slate-600">{t("prefs.currencyIntro")}</p>
      <label className="mt-4 mb-1.5 block font-semibold" htmlFor="pp-currency-code">
        {t("prefs.currencyLabel")}
      </label>
      <div className="field">
        <select
          id="pp-currency-code"
          disabled={!editable}
          value={chosen ?? ""}
          onChange={(e) => onPreferences(withCurrency(preferences, e.target.value || null))}
        >
          <option value="">{t("prefs.currencyCountry")}</option>
          {CURRENCY_CODES.map((c) => (
            <option key={c} value={c}>
              {nameOf(c)}
            </option>
          ))}
        </select>
      </div>
      {chosen && chosen !== "USD" && chosen === prices.currency && (
        <p className="mt-3 text-sm text-slate-500">{t("prefs.currencySame", { code: chosen })}</p>
      )}
      {chosen && chosen !== "USD" && chosen === prices.currency && oldRate !== undefined && (
        <div
          role="status"
          className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-slate-700"
        >
          <p className="m-0">{t("prefs.currencyOldRate", { code: chosen, value: sig(oldRate) })}</p>
          <p className="m-0">{t("prefs.currencyOldRateNow", { code: chosen, value: sig(prices.fx) })}</p>
          {editable && (
            <div className="mt-1 flex flex-wrap gap-x-4">
              <button
                type="button"
                className="min-h-10 text-blue-700 underline"
                onClick={() =>
                  onPreferences(withPref(withPref(preferences, PRICE_PREFS.fx, oldRate), RATE_PREF, null))
                }
              >
                {t("prefs.currencyOldRateMove")}
              </button>
              <button
                type="button"
                className="min-h-10 text-blue-700 underline"
                onClick={() => setPref(RATE_PREF, null)}
              >
                {t("prefs.currencyOldRateRemove")}
              </button>
            </div>
          )}
        </div>
      )}
      {chosen && chosen !== "USD" && chosen !== prices.currency && (
        <ValueRow
          label={t("prefs.currencyRate", { code: chosen })}
          own={prefValue(preferences, RATE_PREF)}
          inUse={currency.currency?.perUsd ?? null}
          worldBank={
            currency.worldBank
              ? t("prefs.currencyWorldBank", {
                  year: currency.worldBank.year,
                  value: sig(currency.worldBank.value),
                })
              : currency.status === "loading"
                ? t("common.loading")
                : prefValue(preferences, RATE_PREF) === undefined
                  ? t("prefs.currencyMissing", { code: chosen })
                  : ""
          }
          editable={editable}
          onCommit={(v) => setPref(RATE_PREF, v)}
          extra={
            <ReasonField
              valueId={RATE_PREF}
              preferences={preferences}
              editable={editable}
              onPreferences={onPreferences}
            />
          }
        />
      )}
      {chosen && <p className="mt-3 text-sm text-slate-500">{t("prefs.currencyHow")}</p>}
      {!editable && <p className="mt-3 text-sm text-slate-500">{t("prefs.readOnly")}</p>}
    </section>
  );
}

/** Purpose: the names of currencies in the language on screen, or null where the browser has none. */
function currencyNames(language: string): Intl.DisplayNames | null {
  try {
    return new Intl.DisplayNames([language, "en"], { type: "currency" });
  } catch {
    return null;
  }
}

/**
 * Purpose: one value of the conversion: its name, the project's own value (empty: the World Bank's, shown greyed
 * in the field), and beneath it the World Bank's value and a way back to it.
 * Commits when the field is left or Enter is pressed; an empty field returns to the World Bank's value.
 */
function ValueRow({
  label,
  own,
  inUse,
  worldBank,
  editable,
  onCommit,
  extra,
}: {
  label: string;
  /** The project's own value, if it has one. */
  own: number | undefined;
  /** The value used without the project's own (the World Bank's or a fallback); null when there is none. */
  inUse: number | null;
  /** The World Bank's value as a sentence, or empty. */
  worldBank: string;
  editable: boolean;
  onCommit: (v: number | null) => void;
  extra?: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  // What was typed is not a number above 0: it stays in the field with a message, and nothing is saved.
  const [invalid, setInvalid] = useState(false);
  const commit = (raw: string) => {
    if (raw.trim() === "") {
      setText(null);
      setInvalid(false);
      if (own !== undefined) onCommit(null);
      return;
    }
    const n = Number(raw.trim().replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) {
      setInvalid(true);
      return;
    }
    setText(null);
    setInvalid(false);
    if (n !== own) onCommit(n);
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-3">
      <label htmlFor={id} className="min-w-48 flex-1 font-semibold">
        {label}
      </label>
      <div className="field w-36">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          readOnly={!editable}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error ${id}-wb` : `${id}-wb`}
          placeholder={own === undefined && inUse !== null ? sig(inUse) : undefined}
          value={text ?? (own === undefined ? "" : sig(own))}
          onChange={(e) => {
            setText(e.target.value);
            setInvalid(false);
          }}
          onBlur={(e) => {
            // Only what was typed: the shown value is rounded and must not replace the stored one.
            if (text !== null) commit(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text !== null) commit((e.target as HTMLInputElement).value);
          }}
          className="text-end"
        />
      </div>
      {invalid && (
        <p id={`${id}-error`} role="alert" className="m-0 w-full text-sm text-red-700">
          {t("prefs.valueInvalid")}
        </p>
      )}
      <div className="flex min-h-10 w-full flex-wrap items-center gap-x-2 text-sm text-slate-500">
        <span id={`${id}-wb`}>{worldBank}</span>
        {editable && own !== undefined && (
          <button
            type="button"
            className="min-h-10 text-blue-700 underline"
            onClick={() => {
              setText(null);
              setInvalid(false);
              onCommit(null);
            }}
          >
            {t("prefs.useWorldBank")}
          </button>
        )}
        {extra}
      </div>
    </div>
  );
}
