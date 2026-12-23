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
};

/** Purpose: a query for a project's saved parts with who saved them last; the caller adds the project and kind. */
export function drawingQuery(db: Database) {
  return db
    .selectFrom("project.drawing as d")
    .leftJoin("iam.user as du", "du.id", "d.updated_by")
    .select([
      "d.kind",
      "d.schema_version",
      "d.doc",
      "d.version",
      "d.updated_at",
      "d.updated_by",
      "du.display_name as updated_by_name",
    ]);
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
}): ProjectDrawing {
  return {
    kind: r.kind as DrawingKind,
    schemaVersion: r.schema_version,
    doc: r.doc,
    version: r.version,
    updatedAt: r.updated_at.toISOString(),
    updatedBy: r.updated_by ? { id: r.updated_by, displayName: r.updated_by_name } : null,
  };
}
