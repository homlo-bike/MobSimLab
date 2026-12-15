import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { periodsFor, weatherPeriods } from "../src/features/calendar-run/model";
import {
  above,
  hvacFullKwhFromService,
  hvacFullKwhPerDay,
  hvacLoad,
  switchKwhPerFrostDay,
  variantShares,
  weatherPlan,
  weatherSettings,
} from "../src/features/calendar-run/weather";
import type { Estimate } from "../src/features/costs/model";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";
import { ClimateSection } from "../src/workspace/ClimateSection";
import {
  CLIMATE_RETRY_MS,
  climateFetcher,
  climatePlace,
  type FetchedClimate,
  type MonthClimate,
  monthsOf,
  needsClimate,
  withClimateValue,
  withFetchedClimate,
} from "../src/workspace/climate";
import { type PreferencesDoc, withChoice, withPref } from "../src/workspace/preferences";

/** A climate with a cold January and a hot July; the other months are mild. */
const mild: MonthClimate = { mean_c: 12, max_c: 17, min_c: 7, max_sd_c: 3, min_sd_c: 3 };
const MONTHS: MonthClimate[] = Array.from({ length: 12 }, (_, i) =>
  i === 0
    ? { mean_c: -1, max_c: 2, min_c: -4, max_sd_c: 3, min_sd_c: 3 }
    : i === 6
      ? { mean_c: 24, max_c: 30, min_c: 17, max_sd_c: 4, min_sd_c: 3 }
      : mild,
);
const FETCHED: FetchedClimate = { lat: 52.5, lon: 13.4, from_year: 1991, to_year: 2020, months: MONTHS };

describe("weather model", () => {
  it("takes the limits from the assumption library, with the project's values on top", () => {
    const w = weatherSettings(null);
    // Rail designed for 25 °C, restrictions 25 °C above it, rails 20 °C above the air: 30 °C air.
    expect(w.heatAirC).toBe(30);
    expect(w.sagAirC).toBe(38);
    expect(w.frostC).toBe(0);
    expect(w.switchHeating).toBe(true);
    const own = weatherSettings(
      withChoice(withPref(null, "climate.frost_day_min_c", -3), "climate.switch_heating", "none"),
    );
    expect(own.frostC).toBe(-3);
    expect(own.switchHeating).toBe(false);
  });

  it("expects hot, very hot and frost days from a month's averages and spreads", () => {
    expect(above(30, 30, 4)).toBeCloseTo(0.5, 6);
    expect(above(30, 25, 0)).toBe(0);
    const w = weatherSettings(null);
    const july = variantShares(MONTHS[6]!, w);
    expect(july.hot + july.very_hot).toBeCloseTo(0.5, 3);
    expect(july.very_hot).toBeCloseTo(above(38, 30, 4), 6);
    expect(july.cold).toBeCloseTo(0, 6);
    const jan = variantShares(MONTHS[0]!, w);
    // Lows average −4 °C: most January days are frost days.
    expect(jan.cold).toBeGreaterThan(0.85);
    expect(jan.ordinary + jan.hot + jan.very_hot + jan.cold).toBeCloseTo(1, 9);
  });

  it("splits each day type's days into weather variants and keeps the totals", () => {
    const cal = {};
    const span = { years: { first: 2027, last: 2027 } };
    const w = weatherSettings(null);
    const [plain] = periodsFor("years", cal, span);
    const [p] = weatherPeriods("years", cal, span, {
      months: MONTHS,
      settings: w,
      hvacFullKwhPerDay: 100,
      switchKwhPerFrostDay: switchKwhPerFrostDay(10, w),
    });
    const weekdays = Object.entries(p!.counts)
      .filter(([k]) => k === "weekday" || k.startsWith("weekday."))
      .reduce((s, [, n]) => s + n, 0);
    expect(weekdays).toBeCloseTo(plain!.counts.weekday!, 2);
    expect(p!.counts["weekday.hot"]).toBeGreaterThan(5);
    expect(p!.counts["weekday.cold"]).toBeGreaterThan(15);
    // 10 switches × 4 kW × 12 h on each frost day.
    expect(switchKwhPerFrostDay(10, w)).toBe(480);
    expect(p!.extra!.switch_heating_kwh).toBeGreaterThan(480 * 20);
    // Heating below 15 °C and cooling above 22 °C, full at 20 °C beyond.
    expect(hvacLoad(-5, w)).toBe(1);
    expect(hvacLoad(12, w)).toBeCloseTo(0.15);
    expect(hvacLoad(18, w)).toBe(0);
    expect(p!.extra!.hvac_kwh).toBe(
      Math.round(
        [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].reduce(
          (s, d, m) => s + d * 100 * hvacLoad(MONTHS[m]!.mean_c, w),
          0,
        ),
      ),
    );
    const [date] = weatherPeriods(
      "date",
      cal,
      { date: "2027-07-14" },
      {
        months: MONTHS,
        settings: w,
        hvacFullKwhPerDay: null,
        switchKwhPerFrostDay: 0,
      },
    );
    expect(Object.values(date!.counts).reduce((s, n) => s + n, 0)).toBeCloseTo(1, 2);
    expect(date!.counts["weekday.hot"]).toBeGreaterThan(0.3);
  });

  it("caps speeds on hot days and adds frozen switches only without switch heating", () => {
    const base = { delayed_share: 0.3, primary_delay_mean_s: 45, primary_delay_max_s: 180 };
    const heated = weatherPlan(weatherSettings(null), base);
    expect(heated.hot).toEqual({
      from_s: 12 * 3600,
      to_s: 20 * 3600,
      speed_cap_kmh: 60,
      overhead_cap_kmh: null,
    });
    expect(heated.very_hot).toMatchObject({ speed_cap_kmh: 60, overhead_cap_kmh: 80 });
    expect(heated.cold).toBeNull();
    const frozen = weatherPlan(weatherSettings(withChoice(null, "climate.switch_heating", "none")), base);
    expect(frozen.cold).toEqual({ delayed_share: 0.4, primary_delay_mean_s: 300, primary_delay_max_s: 900 });
  });

  it("works out heating and cooling power from each line's vehicle-hours and mode", () => {
    const est = {
      lines: [
        { id: "a", mode: "bus", hoursPerYear: 30000 },
        { id: "b", mode: "metro", hoursPerYear: 3000 },
      ],
    } as unknown as Estimate;
    // 300 days a year: 100 bus hours at 15 kW and 10 metro unit-hours at 80 kW.
    expect(hvacFullKwhPerDay(est, undefined)).toBeCloseTo(1500 + 800);
    expect(hvacFullKwhPerDay(null, undefined)).toBeNull();
  });

  it("works out heating and cooling power from the timetables when the Tables tab has not run", () => {
    // 50 tram train-hours at 40 kW and 100 bus hours at 15 kW a weekday.
    expect(
      hvacFullKwhFromService(
        [
          { mode: "tram", hours: 50 },
          { mode: "bus", hours: 100 },
        ],
        undefined,
      ),
    ).toBeCloseTo(2000 + 1500);
    expect(hvacFullKwhFromService([], undefined)).toBeNull();
  });
});

describe("climate in Project preferences", () => {
  afterEach(cleanup);

  it("fetches the climate for the project's location, keeps it and lets the planner change a month", async () => {
    const fetcher = vi.fn(async () => FETCHED);
    let prefs: PreferencesDoc | null = null;
    const { rerender } = render(
      <ClimateSection
        preferences={prefs}
        editable
        onPreferences={(d) => (prefs = d)}
        place={[13.41, 52.52]}
        fetcher={fetcher}
      />,
    );
    await waitFor(() => expect(prefs?.climate?.fetched?.months).toHaveLength(12));
    expect(fetcher).toHaveBeenCalledWith(52.52, 13.41, false);
    rerender(
      <ClimateSection
        preferences={prefs}
        editable
        onPreferences={(d) => (prefs = d)}
        place={[13.41, 52.52]}
        fetcher={fetcher}
      />,
    );
    expect(screen.getByText(/Weather data by Open-Meteo.com/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Jul · Average high (°C)"), { target: { value: "33" } });
    expect(monthsOf(prefs!.climate!)![6]!.max_c).toBe(33);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("tells the planner the climate is unavailable and asks again on Try again", async () => {
    const fetcher = vi.fn(async (_lat: number, _lon: number, again?: boolean) => {
      if (!again) throw new Error("The climate is unavailable right now");
      return FETCHED;
    });
    let prefs: PreferencesDoc | null = null;
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <ClimateSection
          preferences={prefs}
          editable
          onPreferences={(d) => (prefs = d)}
          place={[13.41, 52.52]}
          fetcher={fetcher}
        />
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await screen.findByText(/Could not fetch the climate: The climate is unavailable right now/);
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(prefs?.climate?.fetched?.months).toHaveLength(12));
    expect(fetcher).toHaveBeenLastCalledWith(52.52, 13.41, true);
  });

  it("tells the planner a zone's climate is unavailable instead of showing an empty table", async () => {
    // A large area: the workspace fetches each zone's climate and keeps quiet when it fails (Damascus bug log
    // 11:50Z: Open-Meteo's daily limit, and Preferences → Climate showed an empty table with no message).
    const fetcher = vi.fn(async (_lat: number, _lon: number, again?: boolean) => {
      if (!again) throw new Error("The climate is unavailable right now");
      return FETCHED;
    });
    let prefs: PreferencesDoc | null = {
      values: {},
      climate: {
        zones: [
          { id: "a", name: "Damascus", at: [36.3, 33.5] },
          { id: "b", name: "Suburbs", at: [36.5, 33.6] },
        ],
      },
    };
    render(
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <ClimateSection
          preferences={prefs}
          editable
          onPreferences={(d) => (prefs = d)}
          place={[36.4, 33.5]}
          fetcher={fetcher}
        />
        <MessageConsole />
      </MessageConsoleProvider>,
    );
    await screen.findByText(/Could not fetch the climate: The climate is unavailable right now/);
    expect(fetcher).toHaveBeenCalledWith(33.5, 36.3, false);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(prefs?.climate?.zones?.[0]?.fetched?.months).toHaveLength(12));
    expect(fetcher).toHaveBeenLastCalledWith(33.5, 36.3, true);
    expect(prefs?.climate?.zones?.[1]?.fetched).toBeUndefined();
  });

  it("asks for a location before fetching", () => {
    const fetcher = vi.fn(async () => FETCHED);
    render(
      <ClimateSection preferences={null} editable onPreferences={() => {}} place={null} fetcher={fetcher} />,
    );
    expect(screen.getByText(/Draw the railway or a street line first/)).toBeTruthy();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps the planner's own values when a month is set back", () => {
    const c = withClimateValue(withFetchedClimate({}, FETCHED), 7, "max_c", 33);
    expect(monthsOf(c)![6]!.max_c).toBe(33);
    expect(monthsOf(withClimateValue(c, 7, "max_c", null))![6]!.max_c).toBe(30);
    expect(monthsOf({})).toBeNull();
  });

  it("asks for the climate at the area's centre, as the API kept it when the area was saved", () => {
    expect(climatePlace([13.08, 52.33, 13.76, 52.68], [13.0, 52.0])).toEqual([13.4, 52.5]);
    expect(climatePlace(null, [13.0, 52.0])).toEqual([13.0, 52.0]);
    expect(climatePlace(undefined, null)).toBeNull();
  });

  it("fetches the climate when the project has none, or has one from outside its area", () => {
    const berlin: [number, number, number, number] = [13.08, 52.33, 13.76, 52.68];
    expect(needsClimate({}, null)).toBe(true);
    expect(needsClimate(withFetchedClimate({}, FETCHED), berlin)).toBe(false);
    expect(needsClimate(withFetchedClimate({}, FETCHED), null)).toBe(false);
    // The area moved to Munich: the Berlin climate is fetched again.
    expect(needsClimate(withFetchedClimate({}, FETCHED), [11.36, 48.06, 11.72, 48.25])).toBe(true);
  });
});

describe("climate fetcher", () => {
  const answer = (status: number) =>
    new Response(JSON.stringify(status === 200 ? FETCHED : { message: "unavailable" }), { status });

  it("asks once per place and keeps the answer", async () => {
    const fetchImpl = vi.fn(async () => answer(200));
    const f = climateFetcher(fetchImpl as unknown as typeof fetch);
    await f(52.52, 13.41);
    await f(52.51, 13.39);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("waits longer after each failure before asking the place again, unless asked again", async () => {
    let t = 0;
    let status = 503;
    const fetchImpl = vi.fn(async () => answer(status));
    const f = climateFetcher(fetchImpl as unknown as typeof fetch, () => t);
    const fails = async () =>
      expect(
        await f(52.5, 13.4).then(
          () => "ok",
          () => "failed",
        ),
      ).toBe("failed");
    await fails();
    // Re-renders and re-opened projects get the failure at once.
    await fails();
    await fails();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    t += CLIMATE_RETRY_MS[0];
    await fails();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // Twice as long after the second failure.
    t += CLIMATE_RETRY_MS[0];
    await fails();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    t += CLIMATE_RETRY_MS[0];
    await fails();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    // Try again asks at once.
    status = 200;
    expect((await f(52.5, 13.4, true)).months).toHaveLength(12);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    await f(52.5, 13.4);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });
});
