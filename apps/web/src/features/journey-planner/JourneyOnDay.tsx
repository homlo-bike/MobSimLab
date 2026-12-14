import { type ComponentProps, useMemo, useState } from "react";
import type { SavedStreetLine } from "../street-lines/saved";
import { streetDay } from "../timetables/feed";
import { publishOptionsFrom, useRailPublications } from "../timetables/railPublish";
import type { Network } from "../railways/types";
import type { Timetable } from "./types";
import { dayTypeOf, holidaysFor, type ServiceCalendar, type SimulationYears } from "../../workspace/calendar";
import { JourneyPlanner } from "./JourneyPlanner";

type PlannerProps = ComponentProps<typeof JourneyPlanner>;

interface Props extends Omit<PlannerProps, "streetLines" | "streetTimetables" | "railLines" | "serviceDay"> {
  /** The saved street lines. */
  savedStreet: readonly SavedStreetLine[];
  /** The railway's lines as published for a weekday in the railway tool. */
  weekdayRail: Timetable | null;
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
 * railway tool published; its lines on other day types are planned here when such a day is picked.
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
  return (
    <JourneyPlanner
      {...rest}
      railway={railway}
      streetLines={streetLines}
      streetTimetables={streetTimetables}
      railLines={rail}
      serviceDay={{ date, min: `${years.first}-01-01`, max: `${years.last}-12-31`, onChange: setDate }}
    />
  );
}
