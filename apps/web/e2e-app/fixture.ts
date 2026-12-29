/**
 * The project the end-to-end test opens (e2e-app/README.md): the Damascus example (examples/projects), with a
 * second scenario, "Without T5", that has every object of the network except the tram line T5. Built from the
 * example each time, so it follows the example when that changes; the manifest's checksums are written again.
 *
 * The project also brings the map data its tools read live (the streets of OpenStreetMap, heights and the
 * country's facts), kept in `fetched/` as the app saves them in a project file: the test needs nothing from the
 * internet, and its results do not change when OpenStreetMap does. `E2E_RECORD=1` (record.spec.ts) fetches them
 * again.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { readZip, writeZip } from "../src/features/gtfs/zip";

const HERE = dirname(fileURLToPath(import.meta.url));

export const EXAMPLE = join(
  HERE,
  "..",
  "..",
  "..",
  "examples",
  "projects",
  "damascus-tram-and-bus-network.mslab",
);

/** The map data kept with the test project: `<name>.json.gz` here is `fetched/<name>.json` in the file. */
export const FETCHED = join(HERE, "fetched");
/** The project file format that has the live-fetched files split in parts (`fetched/live-osm-1.json`). */
const FETCHED_FORMAT = "1.6.0";

/** The scenarios of the test project: the base one, as the example has it, and the one without T5. */
export const BASE = { id: "default", name: "Today" };
export const WITHOUT_T5 = { id: "without-t5", name: "Without T5" };
/** How many of the example's bus lines the test project keeps. */
const STREET_LINES = 2;
/** The tram line the second scenario leaves out. */
export const DROPPED_LINE = "T5";

type Wrapped = { kind: string; schemaVersion: number; updatedAt: string; doc: Record<string, unknown> };
type Item = Record<string, unknown> & { scenarios?: string[] };

const both = (x: Item): Item => ({ ...x, scenarios: [BASE.id, WITHOUT_T5.id] });

/**
 * Purpose: write the test project to `out`. Every object of the network (railway, street lines, road depots, cable
 * car and ferry lines, street and junction setups) belongs to both scenarios, except the rail line named DROPPED_LINE, which stays in the base scenario only. With `withFetched`
 * (the default), the map data in FETCHED goes with it. Output: the project's name.
 */
export async function writeFixture(out: string, withFetched = true): Promise<string> {
  const files = await readZip(new Uint8Array(readFileSync(EXAMPLE)), () => true);
  const read = (name: string) => JSON.parse(files[name]!) as Wrapped;

  const railway = read("data/railway.json");
  const rail = railway.doc;
  for (const f of ["stations", "tracks", "switches", "signals", "yards", "changeovers"] as const)
    if (Array.isArray(rail[f])) rail[f] = (rail[f] as Item[]).map(both);
  const lines = rail.lines as Item[];
  if (!lines.some((l) => l.name === DROPPED_LINE)) throw new Error(`the example has no line ${DROPPED_LINE}`);
  rail.lines = lines.map((l) => (l.name === DROPPED_LINE ? l : both(l)));
  files["data/railway.json"] = JSON.stringify(railway);

  // Two of the eight bus lines, so a Run takes minutes, not a quarter of an hour.
  const street = read("data/street-lines.json");
  street.doc.lines = (street.doc.lines as Item[]).slice(0, STREET_LINES).map(both);
  files["data/street-lines.json"] = JSON.stringify(street);

  const depots = read("data/depots.json");
  depots.doc.depots = (depots.doc.depots as Item[]).map(both);
  files["data/depots.json"] = JSON.stringify(depots);

  // The cable car and ferry lines (one entry per tool), and the streets' and junctions' setups.
  if (files["data/plugin-lines.json"]) {
    const plugins = read("data/plugin-lines.json");
    const tools = plugins.doc.tools as Record<string, Item>;
    for (const k of Object.keys(tools)) tools[k] = both(tools[k]!);
    files["data/plugin-lines.json"] = JSON.stringify(plugins);
  }
  for (const name of ["data/street-setups.json", "data/junction-setups.json"])
    if (files[name]) {
      const setups = read(name);
      files[name] = JSON.stringify({ ...setups, doc: (setups.doc as unknown as Item[]).map(both) });
    }

  files["data/scenarios.json"] = JSON.stringify({
    kind: "scenarios",
    schemaVersion: 1,
    updatedAt: railway.updatedAt,
    // `scenarios` holds the copies of the design saved before scenarios existed: none here.
    doc: { scenarios: [], list: [BASE, WITHOUT_T5], base: BASE.id },
  });
  // The timetable comes from Run: the test starts without one, as a project does before its first Run.
  delete files["data/rail-timetable.json"];

  if (withFetched)
    for (const gz of readdirSync(FETCHED).filter((n) => n.endsWith(".json.gz")))
      files[`fetched/${gz.slice(0, -3)}`] = gunzipSync(readFileSync(join(FETCHED, gz))).toString("utf8");

  const manifest = JSON.parse(files["manifest.json"]!) as {
    formatVersion: string;
    project: { name: string };
    files: Record<string, { sha256: string; bytes: number }>;
  };
  if (withFetched) manifest.formatVersion = FETCHED_FORMAT;
  manifest.files = {};
  for (const [name, text] of Object.entries(files)) {
    if (name === "manifest.json") continue;
    const bytes = Buffer.from(text, "utf8");
    manifest.files[name] = { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length };
  }
  files["manifest.json"] = JSON.stringify(manifest, null, 1);
  writeFileSync(out, writeZip(files));
  return manifest.project.name;
}
