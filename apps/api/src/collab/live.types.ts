import { z } from "zod";

/**
 * What one person shows the others of a project while they have it open (10 §1.2 presence): the tab and view they
 * are in, and the object they have selected with its outline on the map. Checked here, since everything in it is
 * passed on to the other people in the project.
 */

const name = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);

/** Longest outline passed on, as JSON text, bytes. A station or a long track simplified on the way. */
export const MAX_SHAPE_BYTES = 48 * 1024;
const MAX_FEATURES = 200;
const GEOMETRY_TYPES = ["Point", "LineString", "Polygon", "MultiPoint", "MultiLineString"] as const;

/**
 * Purpose: whether a value is GeoJSON coordinates of at most `depth` levels of arrays: a position (two or three
 * finite numbers) or arrays of them.
 */
function coordinates(v: unknown, depth: number): boolean {
  if (!Array.isArray(v)) return false;
  if (v.length >= 2 && v.length <= 3 && v.every((x) => typeof x === "number" && Number.isFinite(x)))
    return true;
  return depth > 0 && v.length > 0 && v.every((x) => coordinates(x, depth - 1));
}

const geometry = z.strictObject({
  type: z.enum(GEOMETRY_TYPES),
  coordinates: z.unknown().refine((c) => coordinates(c, 3), "not GeoJSON coordinates"),
});

/** An outline: features with their geometry only; anything else a client sends along is dropped. */
const shape = z
  .object({
    type: z.literal("FeatureCollection"),
    features: z.array(z.object({ type: z.literal("Feature"), geometry })).max(MAX_FEATURES),
  })
  .transform((fc) => ({
    type: "FeatureCollection" as const,
    features: fc.features.map((f) => ({ type: "Feature" as const, properties: {}, geometry: f.geometry })),
  }))
  .refine((fc) => Buffer.byteLength(JSON.stringify(fc)) <= MAX_SHAPE_BYTES, "outline too large");

export const whereBody = z.strictObject({
  /** The project tab (create, gis, simulator, tables…). */
  tab: name,
  /** The view or tool within the tab (rail, street, depots; journey, road…), if any. */
  view: name.nullable(),
  /** The selected object, by the type and id comments use (station 12, street-line "a1b2"). */
  object: z
    .strictObject({
      type: name,
      id: z.union([z.string().min(1).max(100), z.number().int()]).transform(String),
      label: z.string().trim().max(120).optional(),
    })
    .nullable(),
  shape: shape.nullable(),
});

export type Where = z.output<typeof whereBody>;

/** Largest report of a page's checks and messages kept, as JSON text, bytes. */
export const MAX_REPORT_BYTES = 32 * 1024;
const text = z.string().max(400);

/**
 * What a page shows of the project's checks and its console's lines, kept for the agents working in
 * the project (ADR-0035). Replaced by each new report of the same window.
 */
export const reportBody = z
  .strictObject({
    checks: z
      .array(
        z.strictObject({
          source: text,
          label: text,
          live: z.boolean(),
          items: z
            .array(
              z.strictObject({
                severity: z.enum(["error", "warning", "info", "ok"]),
                text,
                detail: text.optional(),
                rule: text.optional(),
              }),
            )
            .max(200),
        }),
      )
      .max(60),
    messages: z
      .array(
        z.strictObject({
          at: z.number().int().nonnegative(),
          kind: z.string().max(40),
          source: text,
          text,
          times: z.number().int().positive(),
        }),
      )
      .max(100),
  })
  .refine((r) => Buffer.byteLength(JSON.stringify(r)) <= MAX_REPORT_BYTES, "report too large");

export type Report = z.output<typeof reportBody>;

/** One person in a project, as the others see them. */
export interface Peer {
  /** The connection (a person can have the project open in two windows). */
  id: string;
  userId: string;
  name: string | null;
  /** The profile picture's version (`/api/projects/:id/people/:userId/picture?v=`), or null when there is none. */
  picture: string | null;
  where: Where | null;
  /** An AI agent working for the person (ADR-0035), shown as itself: its client's name and its last tool. */
  agent?: AgentLabel;
}

/** An agent connection as the others see it. */
export interface AgentLabel {
  /** The agent's client or token name, such as "Claude". */
  client: string;
  /** The tool it called last. */
  tool: string;
}

/** A drawing someone saved, so the others load it. */
export interface Saved {
  kind: string;
  version: number;
  by: { id: string; displayName: string | null } | null;
  at: string;
  /** The agent that saved it for `by`, when one did. */
  agent?: AgentLabel;
}
