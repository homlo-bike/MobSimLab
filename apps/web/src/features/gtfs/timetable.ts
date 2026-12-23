import type { Timetable } from "../journey-planner/types";
import type { GtfsFeed } from "./types";

/**
 * Purpose: the feed's timetable without the routes the planner turned into lines of their own (`converted`,
 * written by the route "Edit" action of earlier versions; projects saved then still carry it).
 */
export function feedTimetable(feed: GtfsFeed): Timetable {
  const done = new Set(feed.converted ?? []);
  if (!done.size) return feed.timetable;
  const tt = feed.timetable;
  return {
    ...tt,
    routes: tt.routes.filter((r) => !done.has(r.route_id)),
    trips: tt.trips.filter((t) => !done.has(t.route_id)),
    frequency_patterns: (tt.frequency_patterns ?? []).filter((p) => !done.has(p.route_id)),
  };
}
