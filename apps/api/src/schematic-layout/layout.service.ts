import { createHash } from "node:crypto";
import { join } from "node:path";
import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { z } from "zod";
import { runTool } from "../geodata/osm-tools";

/**
 * Schematic layout with LOOM (ADR-0025, ADR-0041 amendment): the Schematic tab sends its network as stations and
 * the sections between them with the lines on each; `loom` orders the lines on shared sections and `octi` lays
 * the network out at 45° steps on a grid. LOOM (GPL-3.0, University of Freiburg) runs as separate programs
 * (deploy/Dockerfile, stage loom-build). A large network takes up to a minute, so a layout is a job: it is started,
 * then asked for until it is done. One layout runs at a time; finished layouts are kept by their input.
 */

const id = z.string().min(1).max(200);
const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);

/** What the Schematic tab sends. */
export const layoutBody = z.object({
  stations: z
    .array(z.object({ id, lonLat, notServing: z.array(id).max(200).optional() }))
    .min(2)
    .max(5_000),
  edges: z
    .array(
      z.object({
        from: id,
        to: id,
        lines: z
          .array(z.object({ id, color: z.string().regex(/^#?[0-9a-fA-F]{6}$/) }))
          .min(1)
          .max(200),
      }),
    )
    .min(1)
    .max(20_000),
});
export type LayoutInput = z.infer<typeof layoutBody>;

/** A layout job as the API answers it. */
export interface LayoutView {
  key: string;
  status: "queued" | "running" | "done" | "failed";
  /** Where each station goes, `[lon, lat]`, when done. */
  positions?: Record<string, [number, number]>;
  /** Why it failed, in English, when failed. */
  error?: string;
}

/** Layouts kept, least recently asked for first. */
const KEEP = 64;
/**
 * Most layouts waiting their turn. Each may run up to the timeout (10 minutes by default) per program, and the
 * queue had no end, so a few calls could keep the server busy for hours (code review 2026-12-21, M9).
 */
export const MAX_WAITING_LAYOUTS = 8;

/** Purpose: the line graph LOOM reads (GeoJSON), from the Schematic tab's network. */
export function lineGraph(input: LayoutInput): object {
  const known = new Set(input.stations.map((s) => s.id));
  const features: object[] = input.stations.map((s) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: s.lonLat },
    properties: {
      id: s.id,
      station_id: s.id,
      station_label: s.id,
      ...(s.notServing?.length ? { not_serving: s.notServing } : {}),
    },
  }));
  const at = new Map(input.stations.map((s) => [s.id, s.lonLat]));
  input.edges.forEach((e, k) => {
    if (!known.has(e.from) || !known.has(e.to) || e.from === e.to) return;
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: [at.get(e.from), at.get(e.to)] },
      properties: {
        id: `e${k}`,
        from: e.from,
        to: e.to,
        lines: e.lines.map((l) => ({ id: l.id, label: l.id, color: l.color.replace("#", "") })),
      },
    });
  });
  return { type: "FeatureCollection", features };
}

/** Purpose: where octi put each station, from its output (GeoJSON), by station id. */
export function stationPositions(octiOut: string): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  const g = JSON.parse(octiOut) as {
    features?: {
      geometry?: { type?: string; coordinates?: unknown };
      properties?: { station_id?: unknown };
    }[];
  };
  for (const f of g.features ?? []) {
    const c = f.geometry?.coordinates;
    const sid = f.properties?.station_id;
    if (f.geometry?.type !== "Point" || typeof sid !== "string" || !Array.isArray(c)) continue;
    const [x, y] = c as unknown[];
    if (typeof x === "number" && typeof y === "number") out[sid] = [x, y];
  }
  return out;
}

interface Job {
  view: LayoutView;
}

@Injectable()
export class SchematicLayoutService {
  private readonly log = new Logger("SchematicLayout");
  private readonly jobs = new Map<string, Job>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly timeoutMs = Number(process.env.MOBSIMLAB_SCHEMATIC_LAYOUT_TIMEOUT_MIN ?? 10) * 60_000,
    private readonly dir = process.env.MOBSIMLAB_LOOM_DIR ?? "",
  ) {}

  /** Purpose: the key a layout is kept by: the hash of its input. */
  static keyOf(input: LayoutInput): string {
    return createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 32);
  }

  /** Purpose: start the layout of a network, or answer the one started or kept for the same input. */
  start(input: LayoutInput): LayoutView {
    const key = SchematicLayoutService.keyOf(input);
    const kept = this.touch(key);
    if (kept && kept.view.status !== "failed") return kept.view;
    let waiting = 0;
    for (const j of this.jobs.values()) if (j.view.status === "queued") waiting++;
    if (waiting >= MAX_WAITING_LAYOUTS)
      throw new ServiceUnavailableException(
        `${waiting} network maps are waiting to be laid out; try again in a few minutes`,
      );
    const job: Job = { view: { key, status: "queued" } };
    this.jobs.set(key, job);
    while (this.jobs.size > KEEP) this.jobs.delete(this.jobs.keys().next().value!);
    this.queue = this.queue.then(() => this.run(job, input));
    return job.view;
  }

  /** Purpose: a layout by its key, or null when none is kept. */
  status(key: string): LayoutView | null {
    return this.touch(key)?.view ?? null;
  }

  private touch(key: string): Job | undefined {
    const job = this.jobs.get(key);
    if (job) {
      this.jobs.delete(key);
      this.jobs.set(key, job);
    }
    return job;
  }

  private async run(job: Job, input: LayoutInput): Promise<void> {
    // A layout no longer kept (dropped for newer ones, or started again after it failed) has nobody to ask for
    // it: it is not run (M9).
    if (this.jobs.get(job.view.key) !== job) return;
    job.view = { key: job.view.key, status: "running" };
    const started = Date.now();
    try {
      const graph = Buffer.from(JSON.stringify(lineGraph(input)));
      const maxOutput = 64 * 1024 * 1024;
      const ordered = await runTool(join(this.dir, "loom"), [], {
        input: graph,
        timeoutMs: this.timeoutMs,
        maxOutput,
      });
      const laid = await runTool(join(this.dir, "octi"), ["--retry-on-error"], {
        input: ordered,
        timeoutMs: this.timeoutMs,
        maxOutput,
      });
      job.view = { key: job.view.key, status: "done", positions: stationPositions(laid.toString("utf8")) };
      this.log.log(
        `laid out ${input.stations.length} stations in ${Math.round((Date.now() - started) / 1000)} s`,
      );
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      job.view = { key: job.view.key, status: "failed", error };
      this.log.warn(`layout failed: ${error}`);
    }
  }
}
