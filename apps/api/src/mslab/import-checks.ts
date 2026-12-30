import { promisify } from "node:util";
import { gzip as gzipCb } from "node:zlib";
import { BadRequestException } from "@nestjs/common";
import type { z } from "zod";
import { COMMENT_OBJECT_TYPES, PLACED_OBJECT_TYPES } from "../comments/comments.service";
import type { Database } from "../db/database";
import { BUNDLED } from "../plugins/validate";
import { AreaTooLargeError, checkAreaTiles, storedPolygons } from "../projects/area-polygons";
import { DRAWING_KINDS, isDrawingKind, MAX_DRAWING_BYTES } from "../projects/drawings";
import { areaRoundDrawing } from "../projects/project-area";
import { PROJECT_MODES } from "../projects/projects.controller";
import { INPUTS_PATTERN, isResultKind, MAX_RESULT_BYTES } from "../projects/results";
import { ToolFailedError, type ToolScratch } from "../tool-runner/runner";
import { parseFetched } from "./fetched";
import type { ResultFile } from "./format.mts";
import { commentsFile, historyFile, readResult, RUN_LIMITS, runFile } from "./read-checks";

// Off the main thread, so a large project file does not hold up other requests while it is packed.
const gzip = promisify(gzipCb);

/**
 * Purpose: check once more what the sandboxed reader returned for an opened `.mslab` file and read its entries
 * from the reader's scratch folder, before anything is saved: drawings against the editors' outlines, runs,
 * results, comments and the history of changed values against their limits, plugins against what this
 * MobSimLab has, modes, and the project area (the box round the drawing for a file saved before drawn areas).
 * Output: what the import saves, and `skipped`: what the file holds that this MobSimLab could not take, each
 * with the reason. Throws ToolFailedError for a result of the wrong shape and BadRequestException for an entry
 * that is not valid or too large.
 */
export async function checkImport(db: Database, raw: unknown, scratch: ToolScratch) {
  const r = readResult.safeParse(raw);
  if (!r.success) throw new ToolFailedError("mslab-read returned an unexpected result");
  const res = r.data;
  const skipped = [...res.skipped];

  const drawings: { kind: keyof typeof DRAWING_KINDS; doc: string }[] = [];
  for (const d of res.drawings) {
    if (!isDrawingKind(d.kind)) {
      skipped.push(`${d.kind}: this MobSimLab does not have this tool`);
      continue;
    }
    const file = JSON.parse((await scratch.read(d.file)).toString("utf8")) as { doc: unknown };
    const doc = DRAWING_KINDS[d.kind].schema.safeParse(file.doc);
    if (!doc.success)
      throw new BadRequestException(
        `data/${d.kind}.json: ${doc.error.issues[0]?.message ?? "not a valid drawing"}`.slice(0, 300),
      );
    const json = JSON.stringify(doc.data);
    if (Buffer.byteLength(json) > MAX_DRAWING_BYTES)
      throw new BadRequestException(`data/${d.kind}.json is larger than a drawing may be`);
    drawings.push({ kind: d.kind, doc: json });
  }

  const runs: {
    m: z.infer<typeof runFile>;
    input: string;
    network: string;
    lines: string;
    progress: string | null;
    result: string | null;
    replay: Buffer | null;
    files: { name: string; mediaType: string; content: Buffer }[];
    parts: { name: string; data: Buffer }[];
  }[] = [];
  for (const f of res.runs) {
    const meta = runFile.safeParse(JSON.parse((await scratch.read(f.file)).toString("utf8")));
    if (!meta.success) throw new BadRequestException("a simulation run in the file is not valid");
    const m = meta.data;
    const network = (await scratch.read(f.network)).toString("utf8");
    const lines = (await scratch.read(f.lines)).toString("utf8");
    const replay = f.replay ? await scratch.read(f.replay) : null;
    const parts: { name: string; data: Buffer }[] = [];
    for (const p of f.parts ?? []) {
      const data = await scratch.read(p.file);
      if (data.length > RUN_LIMITS.replay)
        throw new BadRequestException(`simulation run ${m.id} is larger than a run may be`);
      parts.push({ name: p.name, data });
    }
    const runFiles: { name: string; mediaType: string; content: Buffer }[] = [];
    for (const rf of f.files ?? []) {
      const content = await scratch.read(rf.file);
      if (content.length > RUN_LIMITS.file)
        throw new BadRequestException(`simulation run ${m.id} has a file larger than a run file may be`);
      runFiles.push({ name: rf.name, mediaType: rf.mediaType, content });
    }
    const input = JSON.stringify(m.input);
    const progress = m.progress == null ? null : JSON.stringify(m.progress);
    const result = m.result == null ? null : JSON.stringify(m.result);
    if (
      Buffer.byteLength(input) >= RUN_LIMITS.input ||
      network.length > RUN_LIMITS.network ||
      lines.length > RUN_LIMITS.lines ||
      (progress && Buffer.byteLength(progress) >= RUN_LIMITS.json) ||
      (result && Buffer.byteLength(result) >= RUN_LIMITS.json) ||
      (replay && replay.length > RUN_LIMITS.replay)
    )
      throw new BadRequestException(`simulation run ${m.id} is larger than a run may be`);
    runs.push({ m, input, network, lines, progress, result, replay, files: runFiles, parts });
  }

  const results: { kind: string; inputs: string; computedAt: Date; body: Buffer }[] = [];
  for (const f of res.results ?? []) {
    if (!isResultKind(f.kind)) {
      skipped.push(`${f.kind}: this MobSimLab does not keep this kind of result`);
      continue;
    }
    const file = JSON.parse((await scratch.read(f.file)).toString("utf8")) as ResultFile;
    const body = await gzip(JSON.stringify(file.doc));
    if (
      file.kind !== f.kind ||
      !INPUTS_PATTERN.test(file.inputs) ||
      Number.isNaN(Date.parse(file.computedAt)) ||
      body.length > MAX_RESULT_BYTES
    ) {
      skipped.push(`${f.kind}: the saved result is not valid`);
      continue;
    }
    results.push({ kind: f.kind, inputs: file.inputs, computedAt: new Date(file.computedAt), body });
  }

  // Comments (format 1.5): threads on objects this MobSimLab knows, replies after their first comment.
  const comments: z.infer<typeof commentsFile>["comments"] = [];
  if (res.comments) {
    const parsed = commentsFile.safeParse(JSON.parse((await scratch.read(res.comments)).toString("utf8")));
    if (!parsed.success)
      throw new BadRequestException(
        "the comments or the history of changed values in the file are not valid",
      );
    const firsts = new Set<string>();
    for (const c of parsed.data.comments)
      if (
        c.parentId === null &&
        (COMMENT_OBJECT_TYPES as readonly string[]).includes(c.objectType) &&
        // A map pin, street or junction thread only shows where its point is.
        (c.at !== undefined ||
          !PLACED_OBJECT_TYPES.includes(c.objectType as (typeof COMMENT_OBJECT_TYPES)[number])) &&
        // A thread on a simulation run comes only with its run.
        (c.objectType !== "simulation-run" || runs.some((r) => r.m.id === c.objectId)) &&
        c.body.trim()
      ) {
        comments.push(c);
        firsts.add(c.id);
      }
    for (const c of parsed.data.comments)
      if (c.parentId !== null && firsts.has(c.parentId) && c.body.trim()) comments.push(c);
    const left = parsed.data.comments.length - comments.length;
    if (left > 0)
      skipped.push(
        `${left} comment${left === 1 ? "" : "s"}: on objects this MobSimLab does not have, or replies without their thread`,
      );
  }
  const history = res.history
    ? historyFile.safeParse(JSON.parse((await scratch.read(res.history)).toString("utf8")))
    : null;
  if (history && !history.success)
    throw new BadRequestException("the comments or the history of changed values in the file are not valid");
  const historyEntries = history?.success ? history.data.entries : [];
  // Fetched and imported data (format 1.6).
  const fetchedData = res.fetched ? await parseFetched(res.fetched, (n) => scratch.read(n)) : null;

  const installed = await db.selectFrom("plugin.package").select(["plugin_id", "version"]).execute();
  const plugins = res.plugins.filter((pl) => {
    const ok =
      pl.version === null
        ? BUNDLED.some((b) => b.id === pl.id)
        : installed.some((i) => i.plugin_id === pl.id && i.version === pl.version);
    if (!ok)
      skipped.push(
        `plugin ${pl.id}${pl.version ? ` ${pl.version}` : ""}: not installed on this MobSimLab`.slice(0, 300),
      );
    return ok;
  });

  const modes = [...new Set(res.project.modes)].filter((m): m is (typeof PROJECT_MODES)[number] =>
    (PROJECT_MODES as readonly string[]).includes(m),
  );
  // A file saved before projects had drawn polygons carries no area: the box round its drawing, as the
  // project area then was, so the imported project can load its map data straight away.
  const saved = storedPolygons(res.project.areaPolygons);
  // Either may be any size, and a project whose area is too large to list its tiles could not be worked with: such an
  // area in the file is refused; such a box is left out, and the project opens without an area.
  checkAreaTiles(saved);
  let area = saved;
  if (!saved.length) {
    area = areaRoundDrawing(
      Object.fromEntries(drawings.map((d) => [d.kind, JSON.parse(d.doc) as unknown])),
      res.project.areaName ?? res.project.name,
    );
    try {
      checkAreaTiles(area);
    } catch (e) {
      if (!(e instanceof AreaTooLargeError)) throw e;
      area = [];
      skipped.push("the project area: the box round the drawing is too large; draw the area in the project");
    }
  }
  return {
    res,
    skipped,
    drawings,
    runs,
    results,
    comments,
    historyEntries,
    fetchedData,
    plugins,
    modes,
    area,
  };
}
