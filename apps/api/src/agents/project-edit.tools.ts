import { ConflictException, Logger } from "@nestjs/common";
import { z } from "zod";
import { agentAccess } from "./agent-call";
import { DRAWING_KINDS, MAX_DRAWING_BYTES, type DrawingKind } from "../projects/drawings";
import { savedByName } from "../projects/drawing-rows";
import { savedSince, type ProjectActor, type ProjectsService } from "../projects/projects.service";
import type { ProjectRunsService, StreetLineAsk } from "../simulation/project-runs";
import { applyPatch, MAX_PATCH_OPS, PatchError, patchOp, type PatchOp } from "./json-patch";
import { staleBaseText } from "./stale-base";
import { railwayDocProblems } from "./rail.tools";
import { drawingKinds, ProjectToolError, projectId } from "./project.host";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools that change a project: edit_project_data, which saves one part as its editor in the web app does,
 * and the street line tools, which add, change and remove a line as the street line tool draws it.
 */

/** A street line's service band for the agents' tools: its hours and headway. */
const BAND = z.object({
  from_min: z.number().int().min(0).max(1439).describe("start, minutes after midnight"),
  to_min: z
    .number()
    .int()
    .min(0)
    .max(1439)
    .describe("end, minutes after midnight; at or before the start ends the next morning"),
  headway_min: z.number().min(1).max(480).describe("minutes between departures in the band"),
});

/** Purpose: register edit_project_data, in today's place among the project tools. */
/** Where a railway saved by hand without its switch pins is told of (edit_project_data). */
const pinLog = new Logger("edit_project_data");

export function registerProjectEditTools(
  h: RunToolHost,
  d: { projects: ProjectsService; projectRuns?: ProjectRunsService },
): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };

  server.registerTool(
    "edit_project_data",
    {
      title: "Edit project data",
      description:
        "Change one saved part of a project, as its editor in the web app saves it. Read the part first with " +
        "read_project_data and pass its version as base_version (null for a part the project has never saved; for a " +
        "part read from your open proposal, its live_version starts the proposal's part again from the project's " +
        "own). Send either patch, a JSON Patch (RFC 6902: add, remove, replace, move, copy, test, with JSON Pointer " +
        'paths such as "/lines/0/name"), or doc, the whole new document as an object (the only way for a part never ' +
        "saved). The part is checked against its outline, saved as a new " +
        "version, recorded in the project's audit trail with this agent's name, and loaded by everyone who has the " +
        "project open. If someone saved the part since base_version, nothing is saved: read it again and redo the " +
        "change. Owners and Editors of the project only. Keep the document's own fields and ids; give new objects " +
        "ids not used yet in the document. For the railway prefer its own tools (add_rail_station, " +
        "change_rail_track…): stations and tracks added or changed here get their checks, and a station, track, " +
        "switch or railway field the format does not have is refused.",
      inputSchema: {
        project_id: projectId,
        kind: z.enum(drawingKinds).describe("the part to change"),
        base_version: z
          .number()
          .int()
          .min(1)
          .nullable()
          .describe(
            "the version read_project_data gave (or its live_version, for a part from your open proposal); null when the part was never saved",
          ),
        patch: z
          .array(patchOp)
          .min(1)
          .max(MAX_PATCH_OPS)
          .optional()
          .describe("JSON Patch operations applied to the saved document, in order"),
        doc: z.unknown().optional().describe("the whole new document, instead of patch"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run(
      "project:write",
      async (a: {
        project_id: string;
        kind: DrawingKind;
        base_version: number | null;
        patch?: PatchOp[];
        doc?: unknown;
      }) => {
        if ((a.patch === undefined) === (a.doc === undefined))
          throw new ProjectToolError("send either patch or doc, not both and not neither");
        const got = (
          await d.projects.drawings(actor, a.project_id, a.kind, { kind: a.kind, version: a.base_version })
        )[a.kind];
        if ((got?.version ?? null) !== a.base_version)
          throw new ProjectToolError(
            got?.proposal
              ? staleBaseText(a.kind, a.base_version, savedSince(got))!
              : got
                ? `${a.kind} is at version ${got.version}, saved ${got.updatedAt} by ${savedByName(got.updatedBy) ?? "someone"}, not ${a.base_version ?? "never saved"}; read it again with read_project_data and redo the change with base_version ${got.version}`
                : `the project has never saved ${a.kind}; pass base_version null`,
          );
        let next: unknown;
        if (a.patch) {
          if (!got)
            throw new ProjectToolError(
              `the project has never saved ${a.kind}, so there is nothing to patch; nothing was saved. Send the ` +
                `whole document in the doc argument (an object, not inside patch) with base_version null` +
                (a.kind === "railway"
                  ? ', e.g. doc: {"origin": [lon, lat], "mode": "metro", "stations": [], "tracks": [], ' +
                    '"switches": []}; or start the railway with add_rail_station, add_rail_track or ' +
                    "take_over_existing_railways (base_version null), which also check what they add"
                  : ""),
            );
          try {
            next = applyPatch(got.doc, a.patch, MAX_DRAWING_BYTES);
          } catch (e) {
            if (e instanceof PatchError)
              throw new ProjectToolError(`the patch was not applied: ${e.message}`);
            throw e;
          }
        } else next = a.doc;
        const checked = (DRAWING_KINDS[a.kind].schema as z.ZodType<unknown>).safeParse(next);
        if (!checked.success)
          throw new ProjectToolError(
            `the ${a.kind} document does not fit its outline, so it was not saved: ` +
              checked.error.issues
                .slice(0, 5)
                .map((i) => `${i.path.length ? i.path.join("/") : "(document)"}: ${i.message}`)
                .join("; "),
          );
        // A railway written by hand gets the checks the railway tools make of what they add (rail.tools.ts).
        const rail =
          a.kind === "railway"
            ? railwayDocProblems(got?.doc ?? null, checked.data)
            : { refused: [], warnings: [] };
        if (rail.refused.length)
          throw new ProjectToolError(
            "the railway was not saved: " +
              rail.refused.slice(0, 10).join("; ") +
              (rail.refused.length > 10 ? `; and ${rail.refused.length - 10} more` : "") +
              ". x and y are metres east and north of the railway's origin, not longitude and latitude; add and " +
              "change stations and tracks with add_rail_station, change_rail_station, add_rail_track and " +
              "change_rail_track, which place them by lonlat and check them",
          );
        // Switches pinned where they are built, as the railway tools and the editor save them: unpinned, they slide
        // along their tracks when the tracks' curves change (Syria, 23 Dec 2026). A build that fails saves the
        // railway as it is; the next railway tool change or editor build pins it.
        let data = checked.data;
        if (a.kind === "railway" && d.projectRuns) {
          let pinned: unknown;
          try {
            pinned = await d.projectRuns.railwayPins(actor, a.project_id, data);
          } catch (e) {
            // Saved unpinned, but not unseen: a missing run build or failing builds would leave every bulk save so.
            pinLog.warn(
              `edit_project_data saved the railway of project ${a.project_id} without switch pins: ` +
                (e instanceof Error ? e.message : String(e)),
            );
            pinned = null;
          }
          const fits = pinned ? DRAWING_KINDS.railway.schema.safeParse(pinned) : null;
          if (fits?.success) data = fits.data;
        }
        const bytes = Buffer.byteLength(JSON.stringify(data));
        if (bytes > MAX_DRAWING_BYTES)
          throw new ProjectToolError(
            `the ${a.kind} document would be ${bytes} bytes, more than the ${MAX_DRAWING_BYTES} a part may hold`,
          );
        let saved;
        try {
          saved = await d.projects.saveDrawing(
            {
              ...actor,
              agent: { connectionId: h.connectionId, client: h.clientName, tool: "edit_project_data" },
            },
            a.project_id,
            a.kind,
            data,
            a.base_version,
          );
        } catch (e) {
          const stale = staleBaseText(a.kind, a.base_version, e);
          if (stale) throw new ProjectToolError(stale);
          throw e;
        }
        return {
          kind: a.kind,
          saved: true,
          version: saved.version,
          previous_version: a.base_version,
          bytes,
          updated_at: saved.updatedAt,
          ...(rail.warnings.length
            ? {
                warnings: rail.warnings.slice(0, 20),
                check: "run check_railway for the railway tool's findings on the saved railway",
              }
            : {}),
          note:
            agentAccess(a.project_id) === "propose"
              ? "Saved in your proposal for this project, which its person reviews and accepts or rejects in MobSimLab; you read your proposal's version from now on, others still see the saved one."
              : "Saved. Everyone with the project open now sees this version; the change is in the project's audit trail.",
        };
      },
    ),
  );
}

/** Purpose: register add_street_line, change_street_line and remove_street_line, in today's place among the project tools. */
export function registerStreetLineTools(h: RunToolHost, d: { projectRuns: ProjectRunsService }): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const runs = d.projectRuns;
  const lonlat = z
    .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
    .describe("[longitude, latitude]");
  const streetPoint = z.strictObject({
    lonlat,
    kind: z
      .enum(["stop", "end_stop", "via"])
      .optional()
      .describe(
        "stop, end_stop (a terminus) or via (shapes the route, no stop); default: first and last end_stop, the rest stop",
      ),
    name: z.string().trim().max(120).nullable().optional().describe("the stop's name; default: the street's"),
  });
  const lineFields = {
    name: z.string().trim().min(1).max(120).optional(),
    note: z
      .string()
      .max(2000)
      .optional()
      .describe(
        "your notes on this line (reasoning, sources), shown with the line in the street line tool; not used in calculations; an empty text removes them",
      ),
    dry_run: z
      .boolean()
      .optional()
      .describe(
        "route and check the line as a save would, and save nothing: the answer gives the checks and unrouted legs; base_version is not compared",
      ),
    mode: z.enum(["bus", "brt", "trolleybus", "intercity_bus"]).optional(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .nullable()
      .optional()
      .describe("#rrggbb; null for the mode's colour"),
    headway_min: z.number().min(1).max(240).optional().describe("minutes between departures in the peaks"),
    off_peak_headway_min: z
      .number()
      .min(1)
      .max(480)
      .optional()
      .describe("minutes between departures off peak"),
    first_departure_min: z.number().int().min(0).max(1439).optional().describe("minutes after midnight"),
    last_departure_min: z
      .number()
      .int()
      .min(0)
      .max(1439 + 1440)
      .optional()
      .describe("minutes after midnight; past midnight is more than 1440"),
    bands: z
      .array(BAND)
      .optional()
      .describe(
        "service bands (evening, night, ...): between each band's hours the line runs every headway_min instead of its day service (weekdays, and other days without their own); where two overlap the later one runs; [] removes them",
      ),
    night: BAND.nullable()
      .optional()
      .describe("one night band: the same as bands with just this band; null removes the bands"),
    short_turns: z
      .array(
        z.object({
          turn_at: z
            .number()
            .int()
            .min(0)
            .describe("index in the line's points of the stop the trips turn back at"),
          back_from: z
            .number()
            .int()
            .min(0)
            .describe(
              "index in the line's points of the stop they start back from (the other direction's stop)",
            ),
          every: z
            .union([z.literal(2), z.literal(3), z.literal(4)])
            .optional()
            .describe("every 2nd, 3rd or 4th trip of the day turns there"),
          share: z
            .number()
            .gt(0)
            .max(1)
            .optional()
            .describe(
              "instead of every: this share of the day's trips (0.3 for 30 %) turns there, spread evenly",
            ),
          window_from_min: z
            .number()
            .int()
            .min(0)
            .max(2879)
            .optional()
            .describe(
              "with window_to_min instead of every: extra trips half a headway after each departure in this window",
            ),
          window_to_min: z.number().int().min(1).max(2880).optional(),
        }),
      )
      .max(8)
      .optional()
      .describe("trips that turn back before the end of the route; [] removes them"),
    depot: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(
        "the road depot the line pulls out of and in to: a depot's id or name (read_depots), auto (the closest the vehicle fits; new lines start with it) or none",
      ),
  };
  const baseVersion = z
    .number()
    .int()
    .min(1)
    .nullable()
    .describe(
      "the version of street-lines that get_project or read_project_data gave; null when none were saved",
    );
  const scenarioId = z.string().min(1).max(64);
  /** The stage an agent works in, as the railway tools take it (rail.tools.ts). */
  const stage = scenarioId
    .optional()
    .describe(
      "work in this project scenario (stage), from list_project_scenarios: the tool sees the street lines it shows. " +
        "A line you add belongs to it and every scenario after it in the project's order; a line you remove leaves " +
        "it and the later ones; a change applies from it on: a line that also belongs to earlier scenarios keeps " +
        "its old form there, and a new version with a new id (versions in the answer) takes the change. The " +
        "line's stops go with it. Without scenario the tool works on every scenario's lines together",
    );
  /** The scenarios a line added or changed belongs to. */
  const members = z
    .array(scenarioId)
    .min(1)
    .max(50)
    .optional()
    .describe(
      "put the line added or changed, with its stops, in exactly these project scenarios (ids from " +
        "list_project_scenarios); with scenario, only that one and those after it. Without it, a new line belongs " +
        "to scenario and every later one, or to the base scenario when scenario is not given either",
    );
  type LineArgs = {
    project_id: string;
    scenario?: string;
    scenarios?: string[];
    base_version: number | null;
    line?: string;
    name?: string;
    mode?: StreetLineAsk["mode"];
    color?: string | null;
    points?: NonNullable<StreetLineAsk["points"]>;
    headway_min?: number;
    off_peak_headway_min?: number;
    first_departure_min?: number;
    last_departure_min?: number;
    bands?: { from_min: number; to_min: number; headway_min: number }[];
    night?: { from_min: number; to_min: number; headway_min: number } | null;
    short_turns?: {
      turn_at: number;
      back_from: number;
      every?: 2 | 3 | 4;
      share?: number;
      window_from_min?: number;
      window_to_min?: number;
    }[];
    depot?: string;
    note?: string;
    dry_run?: boolean;
  };
  const change = async (action: StreetLineAsk["action"], a: LineArgs, tool: string) => {
    const ask: StreetLineAsk = {
      action,
      ...(a.line !== undefined ? { line: a.line } : {}),
      ...(a.name !== undefined ? { name: a.name } : {}),
      ...(a.mode !== undefined ? { mode: a.mode } : {}),
      ...(a.color !== undefined ? { color: a.color } : {}),
      ...(a.points !== undefined ? { points: a.points } : {}),
      ...(a.headway_min !== undefined ? { headwayMin: a.headway_min } : {}),
      ...(a.off_peak_headway_min !== undefined ? { offPeakHeadwayMin: a.off_peak_headway_min } : {}),
      ...(a.first_departure_min !== undefined ? { firstMin: a.first_departure_min } : {}),
      ...(a.last_departure_min !== undefined ? { lastMin: a.last_departure_min } : {}),
      ...(a.bands !== undefined
        ? {
            bands: a.bands.map((b) => ({
              fromMin: b.from_min,
              toMin: b.to_min,
              headwayMin: b.headway_min,
            })),
          }
        : {}),
      ...(a.night !== undefined
        ? {
            night: a.night && {
              fromMin: a.night.from_min,
              toMin: a.night.to_min,
              headwayMin: a.night.headway_min,
            },
          }
        : {}),
      ...(a.short_turns !== undefined
        ? {
            shortTurns: a.short_turns.map((s) => ({
              turnAt: s.turn_at,
              backFrom: s.back_from,
              trips:
                s.every !== undefined
                  ? { every: s.every }
                  : s.share !== undefined
                    ? { share: s.share }
                    : { fromMin: s.window_from_min ?? NaN, toMin: s.window_to_min ?? NaN },
            })),
          }
        : {}),
      ...(a.depot !== undefined ? { depot: a.depot } : {}),
      ...(a.note !== undefined ? { note: a.note } : {}),
      ...(a.scenario !== undefined ? { scenario: a.scenario } : {}),
      ...(a.scenarios !== undefined ? { scenarios: a.scenarios } : {}),
    };
    let r;
    try {
      r = await runs.streetLineChange(
        { ...actor, agent: { connectionId: h.connectionId, client: h.clientName, tool } },
        a.project_id,
        ask,
        a.base_version,
        a.dry_run === true,
      );
    } catch (e) {
      if (e instanceof ConflictException)
        throw new ProjectToolError(
          "someone saved the street lines since base_version, so nothing was saved; read street-lines again (get_project gives its version) and redo the change",
        );
      throw e;
    }
    const versions = r.versions?.length
      ? {
          versions: r.versions,
          versions_note:
            "new versions for the scenario worked in and the later ones: from keeps the old form in the earlier " +
            "scenarios; use to in this scenario and after it",
        }
      : {};
    if (a.dry_run)
      return {
        saved: false,
        dry_run: true,
        kind: "street-lines",
        version: r.version,
        ...(r.line ? { line: r.line } : {}),
        ...versions,
        checks: r.checks,
        unrouted: r.unrouted,
        note: r.unrouted?.legs
          ? `Not saved: a dry run. ${r.unrouted.legs} legs could not be routed on the streets; move those points onto streets a bus may use (read_street_layout), or check them again, before saving.`
          : "Not saved: a dry run. The line routes on the streets as given; call again without dry_run (base_version from get_project) to save it.",
      };
    return {
      saved: true,
      kind: "street-lines",
      version: r.version,
      previous_version: a.base_version,
      updated_at: r.updatedAt,
      ...(r.line ? { line: r.line } : {}),
      ...versions,
      checks: r.checks,
      unrouted: r.unrouted,
      ...(r.unrouted?.legs
        ? {
            warning: `${r.unrouted.legs} legs of this line could not be routed on the streets; it runs in straight lines there. Move those points onto streets a bus may use, and check a change first with dry_run.`,
          }
        : {}),
      note:
        action === "remove"
          ? "Removed. Everyone with the project open now sees the change; it is in the project's audit trail."
          : "Saved, routed on the streets by the street line tool's engine. When the line is next opened in the street line tool, its route is worked out again with the project's street setups, junctions, delays, level crossings and depot. Everyone with the project open sees the change; it is in the project's audit trail.",
    };
  };
  const write = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  } as const;

  server.registerTool(
    "add_street_line",
    {
      title: "Add street line",
      description:
        "Add a bus, BRT, trolleybus or intercity bus line to a project, as the Create tab's street line tool does: " +
        "the mode's typical vehicle, the project's street rules (driving side, stop grouping, detour and directness " +
        "checks), and the points placed in order on the nearest streets and routed by the tool's own engine on " +
        "OpenStreetMap streets (the project's import where it has one). A line is a closed circuit: it runs through the " +
        "points in order and the last is routed back to the first. Give the stops of both directions in order (out, " +
        "then back), with end stops at the turning points; the way from the last point back to the first has no stops." +
        " Check the routing first with dry_run, which saves nothing. Owners and Editors; saves the project's " +
        "street-lines part as a new version.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        scenario: stage,
        scenarios: members,
        points: z.array(streetPoint).min(2).max(300).describe("the line's stops and via points, in order"),
        ...lineFields,
      },
      annotations: write,
    },
    run("project:write", (a: LineArgs) => change("add", a, "add_street_line")),
  );

  server.registerTool(
    "change_street_line",
    {
      title: "Change street line",
      description:
        "Change one street line of a project: its name, notes, colour, mode, headways and service hours, and with points " +
        "all of its points in order (then it is routed again on the streets, as in the street line tool). A change " +
        "of only the name, notes, colour or timetable keeps the route. dry_run checks the change and saves nothing. " +
        "Owners and Editors; saves the project's " +
        "street-lines part as a new version.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        line: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe("the line's id, or its name when no other line has it"),
        scenario: stage,
        scenarios: members,
        points: z.array(streetPoint).min(2).max(300).optional().describe("every point of the line, in order"),
        ...lineFields,
      },
      annotations: write,
    },
    run("project:write", (a: LineArgs) => change("change", a, "change_street_line")),
  );

  server.registerTool(
    "remove_street_line",
    {
      title: "Remove street line",
      description:
        "Remove one street line from a project. Owners and Editors; saves the project's street-lines part as a new version.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        line: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe("the line's id, or its name when no other line has it"),
        scenario: stage,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run("project:write", (a: LineArgs) => change("remove", a, "remove_street_line")),
  );
}
