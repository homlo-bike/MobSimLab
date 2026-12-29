import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { availableParallelism, setPriority, tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/**
 * The command-line tools of the OpenStreetMap import (06-gis §2.1): osmium cuts and merges OSM files, and
 * osm2pgsql writes them into PostGIS with our flex style (tools/osm). Each tool runs as a child process without
 * a shell, with arguments as a list, a time limit, and its error output in the error message.
 */

/**
 * How much lower the tools' CPU priority is than the API's (nice, 0 to 19). An OpenStreetMap import keeps osmium
 * and osm2pgsql busy for minutes, on every core the container has; at the same priority as the API, pages and
 * agents waited for a core (Webtop, 23 Dec). At 10 the tools still use every idle core, and the API comes first.
 */
export const TOOL_NICE = 10;

/**
 * Purpose: how many cores this process may use: the container's CPU limit (cgroup v2 `cpu.max`) when it has one,
 * else the cores Node sees. Inputs: the cpu.max text (tests). Output: a whole number, at least 1.
 */
export function cpuBudget(cpuMax: string | null = readCpuMax()): number {
  const cores = availableParallelism();
  const m = cpuMax?.trim().match(/^(\d+)\s+(\d+)$/);
  if (!m) return cores;
  return Math.max(1, Math.min(cores, Math.floor(Number(m[1]) / Number(m[2]))));
}

function readCpuMax(): string | null {
  try {
    return readFileSync("/sys/fs/cgroup/cpu.max", "utf8");
  } catch {
    return null;
  }
}

/**
 * Purpose: how many processes osm2pgsql may use: one core fewer than the budget, so the API always keeps one.
 * Output: at least 1.
 */
export function osm2pgsqlProcesses(budget = cpuBudget()): number {
  return Math.max(1, budget - 1);
}

/** Error from a tool run; `message` ends with the last lines the tool wrote to stderr. */
export class ToolError extends Error {}

export interface RunOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** Bytes written to the tool's stdin. */
  input?: Buffer;
  /** Largest stdout kept, bytes. */
  maxOutput?: number;
  /** Answer the last 4 kB of stderr instead of stdout (osm2pgsql prints its version there). */
  stderr?: boolean;
}

/**
 * Purpose: run a tool and collect its standard output.
 * Output: stdout. Throws ToolError on a non-zero exit, a timeout, or output over `maxOutput`.
 */
export function runTool(cmd: string, args: string[], o: RunOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: o.env ?? process.env, stdio: ["pipe", "pipe", "pipe"] });
    // Below the API's priority (TOOL_NICE): lowering a child's priority needs no privilege. A tool that already
    // ended, or a system that refuses, runs as it is.
    if (child.pid !== undefined)
      try {
        setPriority(child.pid, TOOL_NICE);
      } catch {
        // Runs at the API's priority.
      }
    const out: Buffer[] = [];
    let outLen = 0;
    let err = "";
    let failed: Error | null = null;
    const timer = setTimeout(() => {
      failed = new ToolError(`${cmd} took longer than ${Math.round(o.timeoutMs / 60_000)} min`);
      child.kill("SIGKILL");
    }, o.timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      outLen += d.length;
      if (o.maxOutput !== undefined && outLen > o.maxOutput) {
        failed ??= new ToolError(`${cmd} wrote more than ${o.maxOutput} bytes`);
        child.kill("SIGKILL");
        return;
      }
      out.push(d);
    });
    child.stderr.on("data", (d: Buffer) => {
      err = (err + d.toString("utf8")).slice(-4_000);
    });
    child.on("error", (e) => {
      failed ??= new ToolError(
        (e as NodeJS.ErrnoException).code === "ENOENT" ? `${cmd} is not installed` : e.message,
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (failed) return reject(failed);
      if (code !== 0) {
        const tail = err.trim().split("\n").slice(-5).join("\n");
        return reject(new ToolError(`${cmd} failed (exit ${code})${tail ? `: ${tail}` : ""}`));
      }
      resolve(o.stderr ? Buffer.from(err, "utf8") : Buffer.concat(out));
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(o.input);
  });
}

/** Purpose: the folder holding mobsimlab-flex.lua and tag_mapping.lua (`MOBSIMLAB_OSM_STYLE_DIR`). */
export function styleDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.MOBSIMLAB_OSM_STYLE_DIR) return env.MOBSIMLAB_OSM_STYLE_DIR;
  const repo = join(__dirname, "..", "..", "..", "..", "tools", "osm");
  return existsSync(join(repo, "mobsimlab-flex.lua")) ? repo : "/app/osm";
}

/** `[west, south, east, north]` in degrees. */
export type Box = [number, number, number, number];

const boxArg = (b: Box) => b.map((v) => v.toFixed(7)).join(",");

/**
 * Purpose: OSM files in the order `OsmTools.merge` wants them, oldest data first, so the newest copy of an object
 * several files hold is the one kept. Inputs: the files and their data dates (ISO 8601, `dataTimestamp`); a file
 * without a date counts as oldest. Files of the same date keep their order.
 */
export function oldestFirst(files: readonly string[], stamps: ReadonlyMap<string, string>): string[] {
  const at = (f: string) => stamps.get(f) ?? "";
  return [...files].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
}

export class OsmTools {
  private osm2pgsqlVersion: Promise<[number, number]> | null = null;

  constructor(private readonly timeoutMs: number) {}

  /** Purpose: sort one OSM file (Overpass answers are not always in file order). */
  async sort(input: string, output: string): Promise<void> {
    await runTool("osmium", ["sort", "--overwrite", "-o", output, input], { timeoutMs: this.timeoutMs });
  }

  /**
   * Purpose: merge sorted OSM files cut from the same source (Overpass tiles, the cuts of one file) into one; an
   * object found in several files is written once. Files from different sources go through `mergeNewest`.
   */
  async merge(inputs: string[], output: string): Promise<void> {
    await runTool("osmium", ["merge", "--overwrite", "-o", output, ...inputs], { timeoutMs: this.timeoutMs });
  }

  /**
   * Purpose: merge sorted OSM files from different sources (Geofabrik country files, an extract and data added
   * later) into one; an object found in several files is written once, from the last file that holds it.
   * Inputs: the files, oldest data first (`oldestFirst`), so the newest copy of a shared object is kept.
   * `osmium merge` alone drops only copies of the same version: two country files cut on different days hold
   * different versions of a relation both reach (a border or a timezone), both versions stayed, and osm2pgsql
   * stopped with "relation id … appears more than once" (SYR-B6). So each file but the last first loses the
   * objects any later file holds (`osmium removeid`). Each file is read once per earlier file, so this is for a
   * few files, not for many tiles.
   * Side effects: writes and removes `.merge-<i>-` files beside `output`.
   */
  async mergeNewest(inputs: string[], output: string): Promise<void> {
    if (inputs.length < 2) return this.merge(inputs, output);
    const trimmed = inputs
      .slice(0, -1)
      .map((_, i) => join(dirname(output), `.merge-${i}-${basename(output)}`));
    try {
      for (const [i, input] of inputs.slice(0, -1).entries()) {
        const later = inputs.slice(i + 1).flatMap((f) => ["-I", f]);
        await runTool("osmium", ["removeid", "--overwrite", ...later, "-o", trimmed[i]!, input], {
          timeoutMs: this.timeoutMs,
        });
      }
      await runTool("osmium", ["merge", "--overwrite", "-o", output, ...trimmed, inputs.at(-1)!], {
        timeoutMs: this.timeoutMs,
      });
    } finally {
      for (const f of trimmed) await rm(f, { force: true });
    }
  }

  /**
   * Purpose: keep only the objects matching osmium tag filters (such as `w/highway=motorway`) and the nodes and
   * members they reference.
   */
  async tagsFilter(input: string, filters: string[], output: string): Promise<void> {
    await runTool("osmium", ["tags-filter", "--overwrite", "-o", output, input, ...filters], {
      timeoutMs: this.timeoutMs,
    });
  }

  /**
   * Purpose: cut an OSM file to the project area's polygons (a GeoJSON file, area-polygons.ts
   * `polygonsGeoJson`). `smart` keeps whole ways and multipolygons that cross the edge, so roads and buildings at
   * the edge are complete.
   */
  async extractPolygons(input: string, polygonFile: string, output: string): Promise<void> {
    await runTool(
      "osmium",
      ["extract", "--overwrite", "-s", "smart", "-p", polygonFile, "-o", output, input],
      { timeoutMs: this.timeoutMs },
    );
  }

  /**
   * Purpose: cut one OSM file to several sets of polygons in one read of the file, as `extractPolygons` cuts
   * each (`smart`). A country's file is read once instead of once per set.
   * Inputs: the file, and per cut its polygon file and output file; `config` is where the osmium config goes,
   * in the same folder as those files.
   */
  async extractPolygonsTogether(
    input: string,
    cuts: { polygonFile: string; output: string }[],
    config: string,
  ): Promise<void> {
    // osmium reads a config's file names against its own folders, so every file sits in the config's folder and
    // goes by its bare name (an absolute Windows path would otherwise be read as relative).
    const dir = dirname(config);
    for (const c of cuts)
      if (dirname(c.polygonFile) !== dir || dirname(c.output) !== dir)
        throw new Error("extractPolygonsTogether: every file must be in the config's folder");
    const extracts = cuts.map((c) => ({
      output: basename(c.output),
      polygon: { file_name: basename(c.polygonFile), file_type: "geojson" },
    }));
    await writeFile(config, JSON.stringify({ extracts }));
    try {
      // The time limit of one cut for each, as when they were cut one after another.
      await runTool("osmium", ["extract", "--overwrite", "-s", "smart", "-c", config, "-d", dir, input], {
        timeoutMs: this.timeoutMs * Math.max(1, cuts.length),
      });
    } finally {
      await rm(config, { force: true });
    }
  }

  /**
   * Purpose: cut an OSM file to a box. `smart` keeps whole ways and multipolygons that cross the edge, so
   * roads and buildings at the edge are complete.
   */
  async extract(input: string, box: Box, output: string): Promise<void> {
    await runTool(
      "osmium",
      ["extract", "--overwrite", "-s", "smart", "-b", boxArg(box), "-o", output, input],
      { timeoutMs: this.timeoutMs },
    );
  }

  /**
   * Purpose: the OSM data date of a file: the replication timestamp in its header (Geofabrik), else the
   * newest object timestamp; null when the file has neither (Overpass answers without metadata).
   */
  async dataTimestamp(file: string): Promise<string | null> {
    const get = async (args: string[]) =>
      (await runTool("osmium", ["fileinfo", ...args, file], { timeoutMs: this.timeoutMs }))
        .toString("utf8")
        .trim();
    const header = await get(["-g", "header.option.osmosis_replication_timestamp"]).catch(() => "");
    if (header) return header;
    const last = await get(["-e", "-g", "data.timestamp.last"]).catch(() => "");
    return last || null;
  }

  /** The filtered copies of an extract being made or made, by their path (one tags-filter run each). */
  private readonly filtered = new Map<string, Promise<string>>();

  /**
   * Purpose: the extract with only the ways (and their nodes and relations) matching the filters, as a file next
   * to it, made once per extract and filter set. Cutting a tile from this much smaller file takes a fraction of
   * the time of cutting it from the whole extract, so a tool's first view of the streets loads quickly.
   * Output: the path of the filtered file. Side effects: writes it beside the extract (kept with the import).
   */
  filteredExtract(input: string, filters: string[]): Promise<string> {
    // The extract's time and size are in the name: an extract that followed the project area (`osm-tiles.ts`) gets
    // new copies, never the ones made from it before.
    const st = statSync(input, { throwIfNoEntry: false });
    const made = st ? `${Math.round(st.mtimeMs)}:${st.size}` : "";
    const hash = createHash("sha256")
      .update(`${filters.join("\n")}\n${made}`)
      .digest("hex")
      .slice(0, 12);
    const path = `${input.replace(/\.osm\.pbf$/, "")}.only-${hash}.osm.pbf`;
    let p = this.filtered.get(path);
    // A copy removed since it was made (`osm-tiles.ts` removes the copies of an extract that changed) is made again.
    if (p && !existsSync(path)) p = undefined;
    if (!p) {
      p = (async () => {
        if (existsSync(path)) return path;
        const part = `${path}.part-${process.pid}-${Date.now()}`;
        try {
          await runTool(
            "osmium",
            ["tags-filter", "--overwrite", "-f", "pbf", "-o", part, input, ...filters],
            {
              timeoutMs: this.timeoutMs,
            },
          );
          await rename(part, path);
        } catch (e) {
          await rm(part, { force: true });
          throw e;
        }
        return path;
      })();
      p.catch(() => this.filtered.delete(path));
      this.filtered.set(path, p);
    }
    return p;
  }

  /**
   * Purpose: OSM XML for the ways of a box that match osmium tag filters (such as `w/highway=primary,secondary`),
   * with every node they use, like the Overpass tile queries of the street-network service.
   * Inputs: the project's extract, the box, the filters. Output: OSM XML.
   * The box is cut from the extract filtered once (`filteredExtract`), not from the whole extract each time.
   */
  async filteredXml(input: string, box: Box, filters: string[], maxBytes: number): Promise<string> {
    const only = await this.filteredExtract(input, filters);
    const xml = await runTool(
      "osmium",
      ["extract", "-s", "complete_ways", "-b", boxArg(box), "-f", "osm", "-o", "-", only],
      { timeoutMs: this.timeoutMs, maxOutput: maxBytes },
    );
    return xml.toString("utf8");
  }

  /**
   * Purpose: `filteredXml` for many boxes at once, in one osmium run that reads the filtered extract once and
   * writes every box. Cutting each tile in a run of its own read the whole filtered extract again each time (0.1 to
   * 2.4 s a tile on Syria's roads), so a railway check could load only part of its 2,585 tiles in its 60 s (SYR-B8).
   * Inputs: the project's extract, the boxes, the filters, the largest one box's XML may be. Output: the OSM XML of
   * each box, in their order. Throws when osmium fails or a box's XML is larger than `maxBytes`.
   * Side effects: writes the boxes to a folder of its own in the temporary folder, removed after.
   */
  async filteredXmlMany(input: string, boxes: Box[], filters: string[], maxBytes: number): Promise<string[]> {
    if (!boxes.length) return [];
    const only = await this.filteredExtract(input, filters);
    const dir = await mkdtemp(join(tmpdir(), "msl-tiles-"));
    try {
      const config = join(dir, "extracts.json");
      await writeFile(
        config,
        JSON.stringify({
          directory: dir,
          extracts: boxes.map((b, i) => ({ output: `t${i}.osm`, output_format: "osm", bbox: [...b] })),
        }),
      );
      await runTool("osmium", ["extract", "--overwrite", "-s", "complete_ways", "-c", config, only], {
        timeoutMs: this.timeoutMs,
      });
      const out: string[] = [];
      for (let i = 0; i < boxes.length; i++) {
        const file = join(dir, `t${i}.osm`);
        if ((await stat(file)).size > maxBytes)
          throw new ToolError(`osmium wrote more than ${maxBytes} bytes`);
        out.push(await readFile(file, "utf8"));
      }
      return out;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /**
   * Purpose: import an OSM file into `schema` with the flex style; existing tables there are replaced.
   * Inputs: the file, the target schema, whether planned roads are kept, and the database login.
   * Side effects: creates the `osm_*` tables (and osm2pgsql's properties table) in `schema`.
   */
  async osm2pgsql(
    file: string,
    o: {
      schema: string;
      planned: boolean;
      db: { host: string; port: number; name: string; user: string; password: string };
    },
  ): Promise<void> {
    const [major, minor] = await this.version();
    const args = [
      "--create",
      // Slim mode keeps the node locations in the database rather than memory, so large extracts fit in the
      // container's memory limit; --drop removes those tables when the import ends.
      "--slim",
      "--drop",
      `--middle-schema=${o.schema}`,
      "--output=flex",
      `--style=${join(styleDir(), "mobsimlab-flex.lua")}`,
      `--host=${o.db.host}`,
      `--port=${o.db.port}`,
      `--database=${o.db.name}`,
      `--user=${o.db.user}`,
      "--log-progress=false",
      // One core fewer than the container has, so the API keeps one (osm2pgsql's default is every core it sees).
      `--number-processes=${osm2pgsqlProcesses()}`,
    ];
    // From 1.9 osm2pgsql keeps a properties table, by default in the public schema the app role cannot write.
    if (major > 1 || (major === 1 && minor >= 9)) args.push(`--schema=${o.schema}`);
    args.push(file);
    await runTool("osm2pgsql", args, {
      timeoutMs: this.timeoutMs,
      env: {
        PATH: process.env.PATH,
        PGPASSWORD: o.db.password,
        MOBSIMLAB_OSM_SCHEMA: o.schema,
        MOBSIMLAB_OSM_PLANNED: o.planned ? "1" : "0",
      },
    });
  }

  /** Purpose: osm2pgsql's version as [major, minor]. */
  version(): Promise<[number, number]> {
    this.osm2pgsqlVersion ??= runTool("osm2pgsql", ["--version"], { timeoutMs: 30_000, stderr: true })
      .then((b) => {
        const m = b.toString("utf8").match(/version (\d+)\.(\d+)/);
        return (m ? [Number(m[1]), Number(m[2])] : [1, 8]) as [number, number];
      })
      .catch((e) => {
        this.osm2pgsqlVersion = null;
        throw e;
      });
    return this.osm2pgsqlVersion;
  }
}
