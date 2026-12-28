import type { FetchedSummary } from "./fetched";
import type { ProjectFile } from "./format.mts";
import type { MapDataSummary } from "./map-data";

/** What a `.mslab` file says about its own contents: ATTRIBUTION.md, and a demand run's list of saved files. */

/**
 * Purpose: a demand run's result listing only the saved files (the OD matrices) the `.mslab` file carries; other
 * results as they are.
 */
export function withRunFiles(kind: string, result: unknown, carried: readonly string[]): unknown {
  if (kind !== "demand" || !result || typeof result !== "object" || !("files" in result)) return result;
  const listed = (result as { files?: unknown }).files;
  return {
    ...(result as Record<string, unknown>),
    files: Array.isArray(listed) ? listed.filter((f) => typeof f === "string" && carried.includes(f)) : [],
  };
}

/** Purpose: the Contents lines of ATTRIBUTION.md for the fetched data in `fetched/`. */
function fetchedContents(f: FetchedSummary): string[] {
  const out: string[] = [];
  if (f.facts)
    out.push(`- ${f.facts} looked-up location facts (country, holidays, climate, economy figures)`);
  if (f.liveTiles) out.push(`- ${f.liveTiles} map tiles the tools fetched live`);
  if (f.elevationTiles || f.liveHeights)
    out.push(`- elevation: ${f.elevationTiles} tiles and ${f.liveHeights} heights fetched live`);
  if (f.populationLayers.length) out.push(`- ${f.populationLayers.length} population layers`);
  if (f.osmBytes)
    out.push(`- the OpenStreetMap extract of the project area (${(f.osmBytes / 1_048_576).toFixed(1)} MB)`);
  for (const kind of f.leftOut)
    out.push(`- not included, because the file would be larger than a project file may be: ${kind}`);
  return out;
}

/** Purpose: the Sources lines of ATTRIBUTION.md for the fetched data in `fetched/`. */
function fetchedSources(f: FetchedSummary): string[] {
  const out: string[] = [];
  const line = (s: string) => s.replace(/[\r\n]/g, " ").slice(0, 400);
  if (f.osmBytes)
    out.push(
      line(
        `- The map extract in \`fetched/\` is OpenStreetMap data © OpenStreetMap contributors, available under the Open Database Licence (ODbL 1.0): https://www.openstreetmap.org/copyright${f.osmVia ? `, got from ${f.osmVia}` : ""}. Share it under the ODbL.`,
      ),
    );
  if (f.liveTiles)
    out.push(
      "- The map tiles in `fetched/` are OpenStreetMap data © OpenStreetMap contributors, available under the",
      "  Open Database Licence (ODbL 1.0): https://www.openstreetmap.org/copyright. Share them under the ODbL.",
    );
  for (const s of new Set(f.elevationSources)) out.push(line(`- Elevation in \`fetched/\`: ${s}.`));
  if (f.liveHeights && !f.elevationSources.length)
    out.push(
      "- Heights in `fetched/`: Copernicus GLO-30 (© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA).",
    );
  for (const l of f.populationLayers)
    out.push(
      line(
        `- Population layer "${l.name}" in \`fetched/\`: ${
          l.source === "worldpop" ? "WorldPop" : l.source === "ghsl" ? "GHSL" : "the planner's own data"
        }${l.licence ? `, ${l.licence}` : ""}.`,
      ),
    );
  if (f.facts)
    out.push(
      "- Location facts in `fetched/facts.json`: OpenStreetMap (country), Nager.Date (public holidays),",
      "  Open-Meteo (climate, CC BY 4.0), World Bank Open Data (economy figures, CC BY 4.0), the GEBCO grid (water",
      "  depths, public domain, attribution requested: GEBCO Compilation Group) and the shared-bike feeds (GBFS) the",
      "  project's demand runs read, under each feed's own licence.",
    );
  return out;
}

/**
 * Purpose: ATTRIBUTION.md: what the file holds and the sources the project refers to (ADR-0021). Reference
 * data (OpenStreetMap, terrain, population) is not in the file; the project refers to it by id or position.
 */
export function attribution(
  project: ProjectFile,
  drawings: { kind: string; doc: unknown }[],
  runs: number,
  formatVersion: string,
  map: MapDataSummary | null,
  fetched: FetchedSummary | null = null,
): string {
  const lines = [
    `# ${project.name}`,
    "",
    `MobSimLab project file, format ${formatVersion}, saved ${new Date().toISOString().slice(0, 10)}.`,
    "",
    "## Contents",
    "",
    ...drawings.map((d) => `- \`data/${d.kind}.json\``),
    `- ${runs} simulation run${runs === 1 ? "" : "s"}`,
    ...(map
      ? [
          `- map data: ${map.tiles} map tiles (${map.kinds.join(", ")}), water, population and country figures`,
        ]
      : []),
    ...(fetched ? fetchedContents(fetched) : []),
    "",
    "## Sources",
    "",
    ...(map
      ? [
          "- The map data in `map/` (streets, paths, railways, buildings, places, water and the country at the",
          "  project area) is OpenStreetMap data © OpenStreetMap contributors, available under the Open Database",
          "  Licence (ODbL 1.0): https://www.openstreetmap.org/copyright. Share it under the ODbL.",
          `- Population in \`map/population.json\`: ${map.population ?? "not included (no population grid was ready)"}.`,
          "- Country figures in `map/reference.json`: World Bank Open Data, CC BY 4.0.",
        ]
      : [
          "- Street, railway and place references (OpenStreetMap way ids and positions) refer to OpenStreetMap data",
          "  © OpenStreetMap contributors, available under the Open Database Licence (ODbL 1.0). The OpenStreetMap",
          "  data itself is not in this file.",
        ]),
  ];
  if (fetched) lines.push(...fetchedSources(fetched));
  const gtfs = drawings.find((d) => d.kind === "gtfs-network")?.doc as
    { feeds?: { name?: unknown }[] } | undefined;
  for (const f of gtfs?.feeds ?? [])
    if (typeof f.name === "string" && f.name)
      lines.push(
        `- GTFS feed "${f.name.replace(/[\r\n]/g, " ")}": timetable imported by the planner; see the feed's own licence.`,
      );
  return `${lines.join("\n")}\n`;
}
