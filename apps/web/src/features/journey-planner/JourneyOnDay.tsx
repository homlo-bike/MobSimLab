import { type ComponentProps, useMemo, useState } from "react";
import type { SavedStreetLine } from "../street-lines/saved";
import { streetDay } from "../timetables/feed";
import { publishOptionsFrom, useRailPublications } from "../timetables/railPublish";
import type { Network } from "../railways/types";
import type { Timetable } from "./types";
import { dayTypeOf, holidaysFor, type ServiceCalendar, type SimulationYears } from "../../workspace/calendar";
import { JourneyPlanner } from "./JourneyPlanner";
import { useI18n } from "../../i18n/i18n";
import { runTime } from "../../projects/CalcProgress";
import { useScenariosState } from "../scenarios/useScenarios";

type PlannerProps = ComponentProps<typeof JourneyPlanner>;

interface Props extends Omit<
  PlannerProps,
  "streetLines" | "streetTimetables" | "railLines" | "serviceDay" | "railNote"
> {
  /** The saved street lines. */
  savedStreet: readonly SavedStreetLine[];
  /**
   * The railway's weekday trains as the scenario shown's latest Run saved them, with the scenario and when it ran
   * (`runTimetable.ts`); null when the scenario has not run.
   */
  weekdayRail: (Timetable & { scenario?: string; at?: string }) | null;
  railway: Network | null;
  cal: ServiceCalendar;
  years: SimulationYears;
  /** Project preferences values, for planning the railway's lines on other day types. */
  values?: Readonly<Record<string, number>> | null;
}

/** Purpose: the day type of a date (YYYY-MM-DD) in the project's calendar. */
function dayOf(date: string, cal: ServiceCalendar) {
  return dayTypeOf(date, cal, holidaysFor(cal, Number(date.slice(0, 4))));
}

/** Purpose: the first weekday from 15 January of the year, the service day shown first. */
function firstWeekday(year: number, cal: ServiceCalendar): string {
  for (let d = 15; d < 31; d++) {
    const date = `${year}-01-${String(d).padStart(2, "0")}`;
    if (dayOf(date, cal) === "weekday") return date;
  }
  return `${year}-01-15`;
}

/**
 * Purpose: the journey planner on a service day the user picks within the simulation years: the lines run as
 * they do on that day's day type (weekday, Saturday, Sunday or holiday). The railway's weekday lines are those the
 * scenario shown's latest Run saved, with a line that says which scenario and when it ran (or that the scenario
 * has not run); its lines on other day types are planned here when such a day is picked.
 */
export function JourneyOnDay({ savedStreet, weekdayRail, railway, cal, years, values, ...rest }: Props) {
  const [date, setDate] = useState(() => firstWeekday(years.first, cal));
  const dayType = dayOf(date, cal);
  const { publications } = useRailPublications(
    dayType === "weekday" ? null : railway,
    cal,
    publishOptionsFrom(values),
    values,
  );
  const street = useMemo(
    () =>
      savedStreet
        .map((s) => streetDay(s, dayType, cal))
        .filter((d): d is NonNullable<typeof d> => d !== null && d.input.view.points.length >= 2),
    [savedStreet, dayType, cal],
  );
  const streetLines = useMemo(() => street.map((d) => d.input), [street]);
  const streetTimetables = useMemo(() => street.map((d) => d.timetable), [street]);
  const rail = dayType === "weekday" ? weekdayRail : (publications[dayType]?.timetable ?? null);
  const { t } = useI18n();
  const scenarios = useScenariosState();
  let railNote: string | null = null;
  if (dayType === "weekday" && weekdayRail) {
    const id = weekdayRail.scenario ?? scenarios?.base;
    const scenario = scenarios?.list.find((s) => s.id === id)?.name ?? id ?? "";
    railNote = weekdayRail.at
      ? t("jp.railFrom", { scenario, when: runTime(weekdayRail.at) })
      : t("jp.railFromEarlier", { scenario });
  } else if (dayType === "weekday" && railway?.lines?.length) {
    railNote = t("jp.railNoRun");
  }
  return (
    <JourneyPlanner
      {...rest}
      railway={railway}
      streetLines={streetLines}
      streetTimetables={streetTimetables}
      railLines={rail}
      railNote={railNote}
      serviceDay={{ date, min: `${years.first}-01-01`, max: `${years.last}-12-31`, onChange: setDate }}
    />
  );
}
