import { z } from "zod";
import { COMMENT_STATUSES, MAX_COMMENTS_PER_PROJECT } from "../comments/comments.service";
import { MAX_FILE_HISTORY } from "../projects/projects.service";
import { FINISHED_RUN_STATUSES, MSLAB_ZIP_LIMITS, type ProjectFile, RUN_KINDS } from "./format.mts";
import type { MslabReadResult } from "./read.mts";
import { mslabMaxBytes } from "./upload";

/** The checks of what the sandboxed `.mslab` reader returns, made once more in the API before anything is saved. */

/**
 * Limits of the sandboxed reader: a file of up to 1 GB (or less, MOBSIMLAB_MSLAB_MAX_MB) that unpacks to up to
 * 2 GB. It reads the file from disk one entry at a time, so its memory holds about one entry (at most
 * `fileBytes`), not the file.
 */
export const readLimits = () => ({
  inputBytes: mslabMaxBytes(),
  memoryMb: 2048,
  cpuSeconds: 600,
  wallMs: 900_000,
  outputBytes: 1024 * 1024,
  fileBytes: MSLAB_ZIP_LIMITS.fileBytes,
});

/** What the reader returns, checked again here: the API trusts nothing that comes out of the sandbox. */
const scratchName = z.string().regex(/^[A-Za-z0-9_-]{1,80}(\.[A-Za-z0-9]{1,10}){0,2}$/);
export const readResult = z.object({
  formatVersion: z.string().max(20),
  migratedFrom: z.string().max(20).nullable(),
  appVersion: z.string().max(40),
  project: z.object({
    id: z.string().max(36),
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000),
    areaName: z.string().max(200).nullable(),
    modes: z.array(z.string().max(40)).max(20),
    areaPolygons: z
      .array(
        z.object({
          id: z.string().max(41),
          name: z.string().max(200),
          detail: z.enum(["full", "main"]),
          ring: z.array(z.tuple([z.number(), z.number()])).max(2001),
        }),
      )
      .max(50)
      .optional(),
  }),
  plugins: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        enabled: z.boolean(),
        version: z.string().max(64).nullable(),
      }),
    )
    .max(500),
  drawings: z.array(z.object({ kind: z.string().max(40), file: scratchName })).max(200),
  runs: z
    .array(
      z.object({
        file: scratchName,
        network: scratchName,
        lines: scratchName,
        replay: scratchName.nullable(),
        files: z
          .array(
            z.object({
              name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
              mediaType: z.string().min(1).max(100),
              file: scratchName,
            }),
          )
          .max(20)
          .optional(),
        parts: z
          .array(z.object({ name: z.string().regex(/^(movement|road)-[a-z0-9_]{1,40}$/), file: scratchName }))
          .max(40)
          .optional(),
      }),
    )
    .max(2000),
  results: z
    .array(z.object({ kind: z.string().max(40), file: scratchName }))
    .max(100)
    .optional(),
  comments: scratchName.nullable().optional(),
  history: scratchName.nullable().optional(),
  fetched: z
    .object({
      facts: scratchName.nullable(),
      live: z.array(scratchName).max(2000),
      elevation: z
        .object({
          index: scratchName,
          chunks: z.array(z.object({ n: z.number().int().min(1).max(9999), file: scratchName })).max(2000),
        })
        .nullable(),
      population: z
        .object({
          index: scratchName,
          files: z
            .array(
              z.object({
                layer: z.number().int().min(1).max(50),
                n: z.number().int().min(1).max(9999),
                file: scratchName,
              }),
            )
            .max(2000),
        })
        .nullable(),
      osm: z
        .object({ index: scratchName, chunks: z.array(scratchName).min(1).max(999) })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  skipped: z.array(z.string().max(300)).max(500),
}) satisfies z.ZodType<
  Omit<MslabReadResult, "project"> & { project: Omit<ProjectFile, "createdAt" | "updatedAt"> }
>;

const isoDate = z.iso.datetime({ offset: true });
export const runFile = z.object({
  id: z.uuid(),
  kind: z.enum(RUN_KINDS),
  status: z.enum(FINISHED_RUN_STATUSES),
  input: z.record(z.string(), z.unknown()),
  progress: z.unknown(),
  result: z.unknown(),
  error: z.string().max(2000).nullable(),
  createdAt: isoDate,
  startedAt: isoDate.nullable(),
  finishedAt: isoDate.nullable(),
});

const nameOrNull = z.string().max(200).nullable();
export const commentsFile = z.object({
  comments: z
    .array(
      z.object({
        id: z.uuid(),
        objectType: z.string().regex(/^[a-z][a-z-]{1,39}$/),
        objectId: z.string().min(1).max(100),
        parentId: z.uuid().nullable(),
        body: z.string().max(4000),
        author: nameOrNull,
        createdAt: isoDate,
        editedAt: isoDate.nullable(),
        resolvedAt: isoDate.nullable(),
        resolvedBy: nameOrNull,
        status: z.enum(COMMENT_STATUSES).optional(),
        agent: nameOrNull.optional(),
        at: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).optional(),
        label: z.string().min(1).max(200).optional(),
      }),
    )
    .max(MAX_COMMENTS_PER_PROJECT),
});
const stateInFile = z.object({
  value: z.number().finite().nullable(),
  reason: z.string().max(500).nullable(),
});
export const historyFile = z.object({
  entries: z
    .array(
      z.object({
        id: z
          .string()
          .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/)
          .max(120),
        kind: z.enum(["changed", "reason"]),
        before: stateInFile,
        after: stateInFile,
        reason: z.string().max(500).nullable(),
        at: isoDate,
        by: nameOrNull,
      }),
    )
    .max(MAX_FILE_HISTORY),
});

/** Size limits of a run's columns (db/migrations/0007, 0009). */
export const RUN_LIMITS = {
  input: 65536,
  network: 67108864,
  lines: 8388608,
  json: 8388608,
  replay: 67108864,
  file: 268435456,
};
