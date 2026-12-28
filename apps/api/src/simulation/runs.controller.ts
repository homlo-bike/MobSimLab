import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import { capacityParams } from "./params";
import { roadParams, roadScenario } from "./road";
import { calendarParams, calendarPlan } from "./calendar";
import { type DwellPlan, dwellPlan, replayPart, simulationSettings } from "./sim-lab";
import { ProjectRunsService } from "./project-runs";
import { type NewSimulationRun, RunsService } from "./runs.service";
import { lineDesignParams } from "./line-design";
import { LineDesignService } from "./line-design.service";
import { parse } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();
const inputName = z.string().trim().min(1).max(200);
/** The network texts are checked by the kernel when the worker compiles them; here only their size. */
const text = z
  .string()
  .min(2)
  .max(8 * 1024 * 1024);

const networkBody = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("example") }),
  z.strictObject({
    kind: z.literal("files"),
    topology: text,
    topologyName: inputName,
    lines: text,
    linesName: inputName,
  }),
]);

const capacityBody = z.strictObject({
  kind: z.literal("capacity"),
  network: networkBody,
  params: capacityParams,
  sweep: z.boolean(),
});

/** A road run: the period and the scenario the simulator panel built from the project (./road.ts). */
const roadBody = z.strictObject({
  kind: z.literal("road"),
  params: roadParams,
  scenario: roadScenario,
});

/** A calendar run: the rail network (null without rail service), the rail settings and the plan (./calendar.ts). */
const calendarBody = z.strictObject({
  kind: z.literal("calendar"),
  network: networkBody.nullable(),
  params: calendarParams,
  plan: calendarPlan,
});

/**
 * A simulation of the Sim Lab (./sim-lab.ts): the rail network (null without rail service), rail settings and
 * calendar plan as a calendar run, what to run and check, and the street lines for the street peaks.
 */
const simulationBody = z.strictObject({
  kind: z.literal("simulation"),
  network: networkBody.nullable(),
  params: calendarParams,
  plan: calendarPlan,
  simulation: simulationSettings,
  scenario: roadScenario.nullable(),
  // The project scenario (stage) chosen under Map layers: the simulation keeps it as its tag.
  tag: z
    .strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), name: z.string().trim().min(1).max(200) })
    .nullable()
    .optional(),
  // Checked in `start`: a plan the server cannot take is left out, so the simulation still runs (with the page's
  // dwells).
  dwellPlan: z.unknown().optional(),
});

const count = z.number().int().min(0).max(10_000_000);
/** An observed mode share, as a fraction or a percentage (the worker scales the four to add up to 1). */
const share = z.number().finite().min(0).max(100);

/**
 * A demand model run (ADR-0019): the Demand section's bundle as JSON text (contracts/demand-input.schema.json,
 * without streets: the API adds the street tiles of the zones; the worker checks the rest when it reads it),
 * the project's demand values, and the bundle's size for the list.
 */
export const demandBody = z.strictObject({
  kind: z.literal("demand"),
  bundle: z
    .string()
    .min(2)
    .max(8 * 1024 * 1024),
  values: z
    .record(z.string().regex(/^[a-z][a-z0-9_.]{0,99}$/), z.number().finite())
    .refine((v) => Object.keys(v).length <= 1000, "too many demand values"),
  summary: z.strictObject({ zones: count, stops: count, lines: count }),
  gbfsUrl: z
    .url({ protocol: /^https$/ })
    .max(2000)
    .optional(),
  /** What the planner observed, to calibrate to (09 §2.3); the worker checks the details. */
  observed: z
    .strictObject({
      mode_shares: z
        .strictObject({
          car: share,
          transit: share,
          walk: share,
          cycle: share,
        })
        .optional(),
      mean_car_km: z.number().finite().gt(0).lt(1000).optional(),
      counts: z
        .array(
          z.strictObject({
            kind: z.enum(["line", "stop"]),
            id: z.string().min(1).max(300),
            value: z.number().finite().min(0).max(100_000_000),
          }),
        )
        .max(5000)
        .optional(),
    })
    .optional(),
});

/** A line design (ADR-0049): street lines and headways from a finished demand run (./line-design.ts). */
const lineDesignBody = z.strictObject({
  kind: z.literal("line_design"),
  params: lineDesignParams,
});

const startBody = z.discriminatedUnion("kind", [
  capacityBody,
  roadBody,
  demandBody,
  calendarBody,
  lineDesignBody,
  simulationBody,
]);

/** Options of a line design to save as Tables tab scenarios, by rank, with optional names in the same order. */
const saveOptionsBody = z.strictObject({
  options: z.array(z.number().int().min(1).max(10)).min(1).max(10),
  names: z.array(z.string().max(120)).max(10).optional(),
});
const fileName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);

/**
 * Purpose: the Ridership step's input of a simulation with Ridership on: the demand model's input as the Tables
 * tab's Demand section builds it (`ProjectRunsService.demandRun`), in quick mode for a test of one period
 * (worker `demand/quick.py`), or why it could not be built. Never throws: a simulation without it runs with the
 * ridership estimate.
 */
export async function ridershipInput(
  projectRuns: Pick<ProjectRunsService, "demandRun">,
  actor: ProjectActor,
  projectId: string,
  scope: "full" | "period",
): Promise<Pick<NewSimulationRun, "demand" | "ridershipNote">> {
  let built: Awaited<ReturnType<ProjectRunsService["demandRun"]>>;
  try {
    built = await projectRuns.demandRun(actor, projectId);
  } catch (e) {
    // A busy server is said as such, so the simulation is started again later rather than without riders.
    if (e instanceof ServiceUnavailableException) throw e;
    // Anything else is logged and named only in general: the builder's errors can carry inner detail, and the
    // note is saved with the run for every member to read.
    new Logger("RunsController").warn(`ridership input of project ${projectId}: ${String(e)}`);
    return { ridershipNote: "the demand model's input could not be built" };
  }
  if (built.problem) return { ridershipNote: built.problem };
  // Held to the same limits as a demand run started from the Demand section or by an agent.
  const body = demandBody.safeParse({
    kind: "demand",
    bundle: built.bundle,
    values: built.values,
    summary: built.summary,
    ...(built.gbfsUrl ? { gbfsUrl: built.gbfsUrl } : {}),
    ...(built.observed ? { observed: built.observed } : {}),
  });
  if (!body.success) {
    const where = body.error.issues
      .slice(0, 3)
      .map((i) => i.path.join("."))
      .join(", ");
    return { ridershipNote: `the demand model's input is not valid (${where})` };
  }
  const d = body.data;
  return {
    demand: {
      bundle: d.bundle,
      values: d.values,
      quick: scope === "period",
      ...(d.gbfsUrl ? { gbfsUrl: d.gbfsUrl } : {}),
      ...(d.observed ? { observed: d.observed } : {}),
    },
  };
}

/**
 * Purpose: a simulation's dwell plan as the worker takes it (`dwellPlan`), or undefined when there is none or it
 * does not fit: the plan only refines the dwells the page already worked out, so the simulation runs without it.
 */
export function takenDwellPlan(given: unknown): DwellPlan | undefined {
  if (given === undefined) return undefined;
  const plan = dwellPlan.safeParse(given);
  return plan.success ? plan.data : undefined;
}

/**
 * Simulation runs of a project, run by the background worker and saved with the project. Project roles are
 * checked in RunsService (Owners and Editors start and stop runs, every member reads them).
 */
@ApiTag("Simulation runs", "Background simulation runs of a project and their results.")
@Controller("api/projects/:id/simulation-runs")
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly sessions: SessionService,
    private readonly designs: LineDesignService,
    private readonly projectRuns: ProjectRunsService,
  ) {}

  private actor(req: MslRequest): ProjectActor {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    return {
      userId: s.actor.userId,
      role: s.actor.role,
      ipHash: this.sessions.ipHash(req.ip),
      requestId: req.requestId ?? null,
    };
  }

  /** Purpose: the project's saved runs, newest first. */
  @Get()
  @ApiDoc({ summary: "The project's saved runs, newest first" })
  @Requires("projects.read")
  async list(@Param("id") id: string, @Req() req: MslRequest) {
    return { runs: await this.runs.list(this.actor(req), parse(uuid, id)) };
  }

  /**
   * Purpose: the run a line design takes its trips from (ADR-0049): the latest full simulation whose Ridership
   * step kept the demand model's trips, else the latest finished demand run; null when there is neither.
   */
  @Get("line-design/basis")
  @ApiDoc({
    summary: "The run a line design takes its trips from",
    description:
      "The latest full simulation whose Ridership step kept the demand model's trips, else the latest finished demand run; null when there is neither.",
  })
  @Requires("projects.read")
  async designBasis(@Param("id") id: string, @Req() req: MslRequest) {
    return { basis: await this.runs.designBasis(this.actor(req), parse(uuid, id)) };
  }

  /**
   * Purpose: start a run on the background worker. Body: `{ kind: "capacity", network, params, sweep }`, where
   * `network` is `{ kind: "example" }` or `{ kind: "files", topology, topologyName, lines, linesName }`; or
   * `{ kind: "road", params, scenario }` for the road simulation (./road.ts); or
   * `{ kind: "calendar", network, params, plan }` for many years, a date or a row of dates (./calendar.ts).
   * `{ kind: "demand", bundle, values, summary }` for the demand model.
   * `{ kind: "line_design", params }` for street lines and headways designed from a demand run (ADR-0049).
   * `{ kind: "simulation", network, params, plan, simulation, scenario }` for a simulation of the Sim Lab.
   */
  @Post()
  @ApiDoc({
    summary: "Start a run on the background worker",
    description:
      'Body: `{ kind: "capacity", network, params, sweep }`, where `network` is `{ kind: "example" }` or `{ kind: "files", topology, topologyName, lines, linesName }`; or `{ kind: "road", params, scenario }` for the road simulation; or `{ kind: "calendar", network, params, plan }` for many years, a date or a row of dates. `{ kind: "demand", bundle, values, summary }` for the demand model. `{ kind: "line_design", params }` for street lines and headways designed from a demand run. `{ kind: "simulation", network, params, plan, simulation, scenario, tag }` for a simulation of the Sim Lab: one period or every simulation year, day type and the whole service day, with the checks asked for; `tag` is the project scenario `{ id, name }` it runs, kept with the run and never changed.',
    body: startBody,
  })
  @Requires("projects.read")
  async start(@Param("id") id: string, @Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(startBody, body);
    const actor = this.actor(req);
    const projectId = parse(uuid, id);
    if (b.kind === "simulation") {
      const { dwellPlan: given, ...rest } = b;
      const plan = takenDwellPlan(given);
      const sim = { ...rest, ...(plan ? { dwellPlan: plan } : {}) };
      if (!sim.simulation.checks.ridership) return { run: await this.runs.start(actor, projectId, sim) };
      // Only those who may start a run have the demand model's input built for it.
      await this.runs.authorizeStart(actor, projectId);
      const ridership = await ridershipInput(this.projectRuns, actor, projectId, sim.simulation.scope.kind);
      return { run: await this.runs.start(actor, projectId, { ...sim, ...ridership }) };
    }
    return { run: await this.runs.start(actor, projectId, b) };
  }

  /** Purpose: one run with its progress and result. */
  @Get(":runId")
  @ApiDoc({ summary: "One run with its progress and result" })
  @Requires("projects.read")
  async get(@Param("id") id: string, @Param("runId") runId: string, @Req() req: MslRequest) {
    return { run: await this.runs.get(this.actor(req), parse(uuid, id), parse(uuid, runId)) };
  }

  /** Purpose: download a file a run saved next to its result (a demand run's `od.omx`). */
  @Get(":runId/files/:name")
  @ApiDoc({
    summary: "Download a file a run saved next to its result (a demand run's `od.omx`)",
    returns: "The file, as an attachment.",
    response: "binary",
  })
  @Requires("projects.read")
  async file(
    @Param("id") id: string,
    @Param("runId") runId: string,
    @Param("name") name: string,
    @Req() req: MslRequest,
    @Res() res: Response,
  ) {
    const f = await this.runs.file(
      this.actor(req),
      parse(uuid, id),
      parse(uuid, runId),
      parse(fileName, name),
    );
    res.setHeader("Content-Type", f.mediaType);
    res.setHeader("Content-Disposition", `attachment; filename="${f.name}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(f.content);
  }

  /**
   * Purpose: the replay of a road run: gzipped JSON with the street line vehicles' positions (worker
   * `pack_replay`). Sent as stored with `Content-Encoding: gzip`, so the browser unpacks it.
   */
  @Get(":runId/replay")
  @ApiDoc({
    summary: "The replay of a road run",
    description: "Gzipped JSON with the street line vehicles' positions, sent with `Content-Encoding: gzip`.",
    response: "binary",
  })
  @Requires("projects.read")
  async replay(
    @Param("id") id: string,
    @Param("runId") runId: string,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.runs.replay(this.actor(req), parse(uuid, id), parse(uuid, runId));
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Cache-Control", "private, no-cache");
    return new StreamableFile(data);
  }

  /**
   * Purpose: a saved part of a simulation's replay: the movement of a day type (`movement-<day type>`) or a
   * street peak's replay (`road-<peak>`), gzipped JSON sent with `Content-Encoding: gzip`.
   */
  @Get(":runId/parts/:part")
  @ApiDoc({
    summary: "A saved part of a simulation's replay",
    description:
      "The movement of a day type (`movement-<day type>`), a street peak's replay (`road-<peak>`) or the demand model's result of the Ridership step (`ridership-result`): gzipped JSON, sent with `Content-Encoding: gzip`.",
    response: "binary",
  })
  @Requires("projects.read")
  async part(
    @Param("id") id: string,
    @Param("runId") runId: string,
    @Param("part") part: string,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.runs.replayPart(
      this.actor(req),
      parse(uuid, id),
      parse(uuid, runId),
      parse(replayPart, part),
    );
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Cache-Control", "private, no-cache");
    return new StreamableFile(data);
  }

  /**
   * Purpose: a simulation's run record (`RunsRead.runRecord`): what went in and what it did, as a JSON file to keep
   * with a report.
   */
  @Get(":runId/record")
  @ApiDoc({
    summary: "A simulation's run record",
    description:
      "What went into a simulation and what it did, as one JSON document: the run, its scenario, the app's version, the version of each saved part of the project, the settings, the steps asked for and done, and the assumptions the project changed from the library. Sent as a file to download.",
  })
  @Requires("projects.read")
  async record(
    @Param("id") id: string,
    @Param("runId") runId: string,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const run = parse(uuid, runId);
    const record = await this.runs.runRecord(this.actor(req), parse(uuid, id), run);
    res.setHeader("Content-Disposition", `attachment; filename="run-record-${run}.json"`);
    res.setHeader("Cache-Control", "private, no-cache");
    return record;
  }

  /**
   * Purpose: the track layout a simulation ran on, as saved with the run: the rail topology JSON, gzipped and
   * sent with `Content-Encoding: gzip`. Its replay uses it instead of building the railway drawing again.
   */
  @Get(":runId/topology")
  @ApiDoc({
    summary: "The track layout a simulation ran on",
    description:
      "The rail topology saved with the simulation: JSON, gzipped and sent with `Content-Encoding: gzip`. 404 when the simulation ran without a drawn railway.",
    response: "binary",
  })
  @Requires("projects.read")
  async topology(
    @Param("id") id: string,
    @Param("runId") runId: string,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.runs.simulationTopology(this.actor(req), parse(uuid, id), parse(uuid, runId));
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Cache-Control", "private, no-cache");
    return new StreamableFile(data);
  }

  /** Purpose: the scenario a road run ran, as JSON (`RoadScenario`, ./road.ts). */
  @Get(":runId/scenario")
  @ApiDoc({ summary: "The scenario a road run ran, as JSON" })
  @Requires("projects.read")
  async scenario(
    @Param("id") id: string,
    @Param("runId") runId: string,
    @Req() req: MslRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const text = await this.runs.roadScenario(this.actor(req), parse(uuid, id), parse(uuid, runId));
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "private, no-cache");
    return text;
  }

  /**
   * Purpose: save options of a finished line design as Tables tab scenarios (ADR-0049). Body: `{ options: [rank],
   * names?: [name] }`. Output: the scenarios made and the scenarios drawing's new version.
   */
  @Post(":runId/line-design/save")
  @ApiDoc({
    summary: "Save options of a finished line design as Tables tab scenarios",
    returns: "The scenarios made and the scenarios drawing's new version.",
    body: saveOptionsBody,
  })
  @HttpCode(200)
  @Requires("projects.read")
  async saveDesign(
    @Param("id") id: string,
    @Param("runId") runId: string,
    @Body() body: unknown,
    @Req() req: MslRequest,
  ) {
    const b = parse(saveOptionsBody, body);
    return await this.designs.saveOptions(
      this.actor(req),
      parse(uuid, id),
      parse(uuid, runId),
      b.options,
      b.names,
    );
  }

  /** Purpose: run a saved run again with the same network and settings, replacing its result. */
  @Post(":runId/rerun")
  @ApiDoc({ summary: "Run a saved run again with the same network and settings, replacing its result" })
  @HttpCode(200)
  @Requires("projects.read")
  async rerun(@Param("id") id: string, @Param("runId") runId: string, @Req() req: MslRequest) {
    return { run: await this.runs.rerun(this.actor(req), parse(uuid, id), parse(uuid, runId)) };
  }

  /** Purpose: delete a saved run for everyone (a run that is still going is stopped). */
  @Delete(":runId")
  @ApiDoc({ summary: "Delete a saved run for everyone (a run that is still going is stopped)" })
  @Requires("projects.read")
  async remove(@Param("id") id: string, @Param("runId") runId: string, @Req() req: MslRequest) {
    await this.runs.remove(this.actor(req), parse(uuid, id), parse(uuid, runId));
    return { ok: true };
  }

  /** Purpose: pause a simulation after the step it is on; it keeps the steps it has done. */
  @Post(":runId/pause")
  @ApiDoc({ summary: "Pause a simulation after the step it is on" })
  @HttpCode(200)
  @Requires("projects.read")
  async pause(@Param("id") id: string, @Param("runId") runId: string, @Req() req: MslRequest) {
    return { run: await this.runs.pause(this.actor(req), parse(uuid, id), parse(uuid, runId)) };
  }

  /** Purpose: resume a paused or failed simulation with the step after the last one it finished. */
  @Post(":runId/resume")
  @ApiDoc({ summary: "Resume a paused simulation with its next step" })
  @HttpCode(200)
  @Requires("projects.read")
  async resume(@Param("id") id: string, @Param("runId") runId: string, @Req() req: MslRequest) {
    return { run: await this.runs.resume(this.actor(req), parse(uuid, id), parse(uuid, runId)) };
  }

  /** Purpose: stop a queued, running or paused run. */
  @Post(":runId/cancel")
  @ApiDoc({ summary: "Stop a queued, running or paused run" })
  @HttpCode(200)
  @Requires("projects.read")
  async cancel(@Param("id") id: string, @Param("runId") runId: string, @Req() req: MslRequest) {
    return { run: await this.runs.cancel(this.actor(req), parse(uuid, id), parse(uuid, runId)) };
  }
}
