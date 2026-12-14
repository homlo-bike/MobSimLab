import { activePlugins, pluginConverter, type Plugin } from "../../plugins/registry";
import type { Timetable } from "../journey-planner/types";
import type { GtfsEngineLoader } from "./types";
import { writeZip } from "./zip";
import type { Weekend } from "../../workspace/calendar";

/** At most this many feeds, and this much JSON, fit in the project (the drawing's limits in the API). */
export const MAX_FEEDS = 5;
export const MAX_DOC_BYTES = 8 * 1024 * 1024 - 64 * 1024;

/** Purpose: whether the GTFS plugin is present (its importer and exporter). */
export function gtfsAvailable(plugins: readonly Plugin[] = activePlugins()) {
  return {
    importer: pluginConverter("importers", "gtfs_import", plugins),
    exporter: pluginConverter("exporters", "gtfs_export", plugins),
  };
}

/** Purpose: `YYYYMMDD` as `YYYY-MM-DD`, and back. */
export const isoDate = (d: string) =>
  d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d;

/** Purpose: the GTFS route type of every plugin mode, for modes the core does not know. */
export function pluginRouteTypes(plugins: readonly Plugin[] = activePlugins()): Record<string, number> {
  return Object.fromEntries(plugins.flatMap((p) => p.modes.map((m) => [m.id, m.gtfsRouteType])));
}

/** Purpose: the project name as a file name, such as `harbour-loop-gtfs.zip`. */
export function feedFileName(project: string): string {
  const slug = project
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "mobsimlab"}-gtfs.zip`;
}

/**
 * Purpose: export a timetable as a GTFS feed and let the browser save it (`<project>-gtfs.zip`), valid for a
 * year from today.
 * Inputs: the GTFS engine loader, the timetable (service ids weekday, saturday, sunday, holiday), the project
 * name, the feed language, the public holidays (YYYYMMDD) on which the holiday service runs and the weekend.
 * Side effects: loads the GTFS engine; starts a file save.
 */
export async function saveFeed(
  loadEngine: GtfsEngineLoader,
  timetable: Timetable,
  {
    projectName,
    lang,
    holidays,
    weekend,
  }: { projectName: string; lang: string; holidays?: string[]; weekend?: Weekend },
): Promise<void> {
  const engine = await loadEngine();
  const today = new Date();
  const day = (d: Date) => d.toISOString().slice(0, 10).replaceAll("-", "");
  const files = await engine.export(timetable, {
    agency_name: projectName || "MobSimLab",
    agency_url: window.location.origin,
    agency_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    lang,
    start_date: day(today),
    end_date: day(new Date(today.getTime() + 365 * 86_400_000)),
    route_types: pluginRouteTypes(),
    feed_version: today.toISOString(),
    ...(holidays?.length ? { holidays } : {}),
    ...(weekend ? { weekend: { rest: weekend.rest, second: weekend.second } } : {}),
  });
  const url = URL.createObjectURL(new Blob([writeZip(files) as BlobPart], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = feedFileName(projectName);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
