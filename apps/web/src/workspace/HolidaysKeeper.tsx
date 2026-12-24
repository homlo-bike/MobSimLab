import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { usePublishJob } from "../shell/jobs";
import {
  type CalendarApi,
  calendarApi,
  calendarFrom,
  simulationYearsFrom,
  withCalendar,
  type ServiceCalendar,
  withCountryCustoms,
  withCountryMoved,
  withFetched,
  yearList,
} from "./calendar";
import type { PreferencesDoc } from "./preferences";

const DEFAULT_API = calendarApi();

/**
 * Purpose: the calendar for `code`: when its kept holidays are another country's (the project's country changed),
 * without them and without that country's usual weekend.
 */
const forCountry = (cal: ServiceCalendar, code: string): ServiceCalendar =>
  cal.fetchedFor ? withCountryMoved(cal, cal.fetchedFor, code) : cal;

/**
 * Purpose: keep the public holidays and the weekend of the project's country (Project preferences → Calendar
 * and years) in the project as soon as the country is known, so calendar runs and every tool's day types have
 * them without Preferences being opened first. The Calendar's own country, when set, wins over the project's.
 * Shows in the bar at the bottom of the project while it fetches. Renders nothing itself.
 * Side effects: fetches the holidays of the simulation years the project has no copy of (once per country and
 * year a session) and saves them, with the country's weekend and Eid days, in the project's preferences.
 */
export function HolidaysKeeper({
  country,
  preferences,
  onPreferences,
  api = DEFAULT_API,
  today = new Date(),
}: {
  /** The project's country, ISO alpha-2, or null while unknown. */
  country: string | null;
  preferences: PreferencesDoc | null;
  /** Saves the preferences; absent while they load or for a reader, who cannot keep the holidays. */
  onPreferences?: (doc: PreferencesDoc) => void;
  api?: CalendarApi;
  today?: Date;
}) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(false);
  usePublishJob(loading ? { label: t("cal.title"), step: t("cal.loading"), overall: null } : null);
  const latest = useRef({ preferences, onPreferences });
  latest.current = { preferences, onPreferences };
  const saved = calendarFrom(preferences);
  const code = (saved.country ?? country ?? "").toUpperCase();
  const valid = /^[A-Z]{2}$/.test(code);
  const cal = valid ? forCountry(saved, code) : saved;
  const years = yearList(simulationYearsFrom(preferences, today));
  const missing = valid && onPreferences ? years.filter((y) => !cal.fetched?.[String(y)]) : [];
  // The country's weekend and Eid days, where the project has not saved them yet.
  const customsDue =
    valid && !!onPreferences && JSON.stringify(withCountryCustoms(cal, code)) !== JSON.stringify(saved);

  useEffect(() => {
    if (!customsDue || missing.length) return;
    const cur = latest.current;
    const now = calendarFrom(cur.preferences);
    if (cur.onPreferences && (now.country ?? country ?? "").toUpperCase() === code)
      cur.onPreferences(withCalendar(cur.preferences, withCountryCustoms(forCountry(now, code), code)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the customs start to differ; the latest preferences come from a ref
  }, [customsDue, missing.length, code]);

  useEffect(() => {
    if (!missing.length) return;
    let stop = false;
    setLoading(true);
    Promise.all(missing.map((y) => api.holidays(code, y).then((days) => [y, days] as const)))
      .then(
        (got) => {
          const cur = latest.current;
          if (stop || !cur.onPreferences) return;
          const now = calendarFrom(cur.preferences);
          // The country changed while the holidays were fetched: the next run fetches the new one's.
          if ((now.country ?? country ?? "").toUpperCase() !== code) return;
          let next = forCountry(now, code);
          // An answer that is not a list of days (a proxy's error page, an older server) is not kept.
          const lists = got.filter(([, days]) => Array.isArray(days));
          if (!lists.length) return;
          for (const [y, days] of lists) if (!next.fetched?.[String(y)]) next = withFetched(next, y, days);
          next = { ...next, fetchedFor: code };
          cur.onPreferences(withCalendar(cur.preferences, withCountryCustoms(next, code)));
        },
        // Preferences → Calendar and years shows the error and a retry.
        () => undefined,
      )
      .finally(() => {
        if (!stop) setLoading(false);
      });
    return () => {
      stop = true;
      setLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again only when the missing years or the country change
  }, [missing.join(), code]);
  return null;
}
