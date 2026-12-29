import { describe, expect, it } from "vitest";
import { convertTo, countryRate } from "../src/features/costs/currency";
import { pricesFrom, type CountryEconomy } from "../src/features/costs/economy";
import { projectCurrency } from "../src/server/runs/engines";
import { preferencesChange } from "../src/server/preferencesEdit";

const SYRIA: CountryEconomy = {
  country: { iso3: "SYR", iso2: "SY", name: "Syrian Arab Republic" },
  ppp: { year: 2022, value: 0.81 },
  fx: { year: 2022, value: 25.06 },
  usDeflator: { base: { year: 2023, value: 100 }, latest: { year: 2025, value: 105 } },
  source: { name: "World Bank", note: "", licence: "CC BY 4.0", url: "" },
};

describe("one exchange rate for the country's own currency", () => {
  it("takes the country's rate, the project's own or the World Bank's, and ignores an old display rate", () => {
    const wb = pricesFrom(SYRIA, {});
    expect(countryRate("SYP", wb)).toEqual({ code: "SYP", perUsd: 25.06, year: null, own: false });
    const own = pricesFrom(SYRIA, { "cost.country.fx": 130 });
    expect(countryRate("SYP", own)).toEqual({ code: "SYP", perUsd: 130, year: null, own: true });
    // Another currency, or no country known: the currency's own rate applies.
    expect(countryRate("EUR", own)).toBeNull();
    expect(countryRate("SYP", null)).toBeNull();
    expect(countryRate("USD", own)).toBeNull();
    // The cost tables need no conversion; US dollar figures (scenarios) convert at the same rate.
    const syp = countryRate("SYP", own);
    expect(convertTo(syp, "SYP", own.fx)).toEqual({ currency: "SYP", rate: 1 });
    expect(convertTo(syp, "USD", 1)).toEqual({ currency: "SYP", rate: 130 });
  });

  it("does the same in the calculations the agents and runs read", async () => {
    const api = { economy: async () => SYRIA } as unknown as Parameters<typeof projectCurrency>[1];
    const prefs = { values: { "currency.per_usd": 2500, "cost.country.fx": 130 }, currency: "SYP" };
    const local = pricesFrom(SYRIA, prefs.values);
    const notes: string[] = [];
    expect((await projectCurrency(prefs, api, notes, local))?.perUsd).toBe(130);
    // The old rate is not dropped without a word.
    expect(notes).toEqual([
      expect.stringContaining("own rate of 2500 SYP per US$ (currency.per_usd) is not used"),
    ]);
    // Another currency keeps its own rate.
    const eur = { values: { "currency.per_usd": 0.9 }, currency: "EUR" };
    expect((await projectCurrency(eur, api, [], local))?.perUsd).toBe(0.9);
  });
});

describe("set_project_values: the price conversion (SYR-G2)", () => {
  it("sets and reads the project's own PPP, exchange rate, price rise and currency rate", () => {
    const done = preferencesChange(
      { values: {} },
      { action: "set", prices: { ppp: 40, exchange_rate: 130, price_rise: 1.1, reason: "2026 pound" } },
    );
    expect(done.doc?.values).toEqual({
      "cost.country.ppp": 40,
      "cost.country.fx": 130,
      "cost.country.escalation": 1.1,
    });
    expect(done.doc?.reasons?.["cost.country.fx"]).toBe("2026 pound");
    expect(done.changed).toEqual(["cost.country.ppp", "cost.country.fx", "cost.country.escalation"]);
    expect(done.settings?.prices).toEqual({
      ppp: 40,
      exchange_rate: 130,
      price_rise: 1.1,
      currency_rate: null,
      reasons: { ppp: "2026 pound", exchange_rate: "2026 pound", price_rise: "2026 pound" },
    });

    // null goes back to the World Bank's value, with its reason.
    const back = preferencesChange(done.doc, { action: "set", prices: { exchange_rate: null } });
    expect(back.doc?.values["cost.country.fx"]).toBeUndefined();
    expect(back.doc?.reasons?.["cost.country.fx"]).toBeUndefined();

    const read = preferencesChange(back.doc, { action: "read", keys: [] });
    expect((read.settings?.prices as Record<string, unknown>).ppp).toBe(40);
    const rate = preferencesChange(null, { action: "set", prices: { currency_rate: 0.92 } });
    expect(rate.doc?.values["currency.per_usd"]).toBe(0.92);
    // It says when the rate is used, as the read does.
    expect(rate.notes).toEqual([expect.stringContaining("currency_rate is used only while")]);
    expect((rate.settings?.prices as Record<string, unknown>).currency_rate_note).toMatch(/is ignored/);
  });

  it("refuses a value of 0 or below", () => {
    expect(() => preferencesChange(null, { action: "set", prices: { ppp: 0 } })).toThrow(/above 0/);
    expect(() => preferencesChange(null, { action: "set", prices: { price_rise: -1 } })).toThrow(/above 0/);
  });
});
