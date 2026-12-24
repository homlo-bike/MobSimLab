import { sql } from "kysely";
import type { Database } from "../db/database";
import type { DrawingKind } from "./drawings";
import type { ProjectDrawing } from "./projects.service";

/** A saved part as the projects service reads it from `project.drawing`. */
export type DrawingRow = {
  kind: string;
  schema_version: number;
  doc: unknown;
  version: number;
  updated_at: Date;
  updated_by: string | null;
  updated_by_name: string | null;
  agent_client?: string | null;
  agent_tool?: string | null;
};

/**
 * Purpose: a query for a project's saved parts with who saved them last, and the agent when one saved the current
 * version for its person (its kept version says so); the caller adds the project and kind.
 */
export function drawingQuery(db: Database) {
  return drawingMetaQuery(db).select("d.doc");
}

/**
 * Purpose: `drawingQuery` with each document as its JSON text (`doc`), for an answer that passes it on as it is:
 * parsing a large drawing and writing it out again held the API's one thread for tens of ms a call (load test,
 * 24 Dec: the drawings call was the slowest page call).
 */
export function drawingTextQuery(db: Database) {
  return drawingMetaQuery(db).select(sql<string>`d.doc::text`.as("doc"));
}

/** Purpose: `drawingQuery` without the document. */
function drawingMetaQuery(db: Database) {
  return db
    .selectFrom("project.drawing as d")
    .leftJoin("iam.user as du", "du.id", "d.updated_by")
    .leftJoin("project.drawing_version as dv", (j) =>
      j
        .onRef("dv.project_id", "=", "d.project_id")
        .onRef("dv.kind", "=", "d.kind")
        .onRef("dv.version", "=", "d.version"),
    )
    .select([
      "d.kind",
      "d.schema_version",
      "d.version",
      "d.updated_at",
      "d.updated_by",
      "du.display_name as updated_by_name",
      "dv.agent_client",
      "dv.agent_tool",
    ]);
}

/**
 * Purpose: who saved a part last as an agent is told it: the agent's name for its person when an agent saved it
 * (Syria, 23 Dec 2026: the agent's saves showed as its person's), else the person's name; null when unknown.
 */
export function savedByName(by: ProjectDrawing["updatedBy"] | undefined): string | null {
  if (!by) return null;
  if (by.agent) return `${by.agent.client} (agent, for ${by.displayName ?? "its person"})`;
  return by.displayName;
}

/** Purpose: a saved part's row as the projects service gives it. */
export function drawing(r: {
  kind: string;
  schema_version: number;
  doc: unknown;
  version: number;
  updated_at: Date;
  updated_by: string | null;
  updated_by_name: string | null;
  agent_client?: string | null;
  agent_tool?: string | null;
}): ProjectDrawing {
  return {
    kind: r.kind as DrawingKind,
    schemaVersion: r.schema_version,
    doc: r.doc,
    version: r.version,
    updatedAt: r.updated_at.toISOString(),
    updatedBy: savedBy(r),
  };
}

/** Purpose: who saved a part's row last, with the agent when one saved it for its person. */
export function savedBy(r: {
  updated_by: string | null;
  updated_by_name: string | null;
  agent_client?: string | null;
  agent_tool?: string | null;
}): ProjectDrawing["updatedBy"] {
  if (!r.updated_by) return null;
  return {
    id: r.updated_by,
    displayName: r.updated_by_name,
    ...(r.agent_client ? { agent: { client: r.agent_client, tool: r.agent_tool ?? null } } : {}),
  };
}
