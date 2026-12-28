import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from "@nestjs/common";
import { DATABASE, type Database } from "../db/database";
import { GeodataService } from "../geodata/geodata.service";
import { type ProjectActor, ProjectsService, type ProjectSummary } from "../projects/projects.service";
import { ToolFailedError, ToolInputError, ToolRunner } from "../tool-runner/runner";
import { withRunFiles } from "./attribution";
import { exportProject, mslabFileName, type SavedMslab } from "./export";
import { checkImport } from "./import-checks";
import { freeName, queueMapExtract, saveImport } from "./import-save";
import { readLimits } from "./read-checks";
import { MslabMapService } from "./map-data";
import { ALL_FETCHED, type FetchedChoice, MslabFetchedService } from "./fetched";

/** Kept importable from here, where they were before they moved. */
export { freeName, mslabFileName, type SavedMslab, withRunFiles };

/** What an import created and what it left out. */
export interface ImportOutcome {
  project: ProjectSummary;
  /** What the file holds that this MobSimLab could not take, each with the reason. */
  skipped: string[];
  /** The file's format version when it was upgraded on the way in. */
  migratedFrom: string | null;
  /** Kinds of data from the file that a job is still bringing in ("osm": the map extract's import is queued). */
  queued: string[];
}

/**
 * Save a project as a `.mslab` file and open one as a new project (ADR-0021). Export reads the project from the
 * database in the API; import reads the uploaded file only in the sandboxed tool-runner (`mslab-read`) and
 * saves what it returns after checking it once more.
 */
@Injectable()
export class MslabService {
  private readonly logger = new Logger(MslabService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly tools: ToolRunner,
    private readonly map: MslabMapService,
    private readonly fetched: MslabFetchedService,
    // Absent when the API is assembled without imports (some tests): a file's map extract is then skipped.
    @Optional() private readonly geodata?: GeodataService,
  ) {}

  /**
   * Purpose: refuse a caller who may not save the project as a file: 404 when they may not open it, 403 when they
   * see it only because it is public. Checked again when a file made earlier is downloaded.
   */
  async assertMaySave(actor: ProjectActor, id: string): Promise<void> {
    if ((await this.projects.get(actor, id)).viaPublic)
      throw new ForbiddenException("public projects are read-only; ask the owner for access");
  }

  /**
   * Purpose: the project as a `.mslab` file. Members may save a copy; people who see the project only because it
   * is public may not (403), as they may not duplicate it.
   * Inputs: `includeRuns` adds the finished simulation runs, `includeMap` the viewer's map data and
   * `includeResults` the results the tools worked out; `includeVehicles` false leaves out the own vehicles and fleet;
   * `includeComments` and `includeHistory` add the comments and the history of changed values (format 1.5);
   * `fetched` names the kinds of fetched and imported data to add (format 1.6): location facts, live tiles,
   * elevation and population layers. `signal` stops the save between its steps and removes what was written
   * (the caller hung up: a proxy that gave up kept a full save running for each retry, 2026-12-23).
   * Output: the file name, its size and where it was written; call `done` once it was sent.
   * Side effects: writes the file to a temporary folder; audit `project.exported` (runs included, size).
   */
  async export(
    actor: ProjectActor,
    id: string,
    includeRuns: boolean,
    includeMap = false,
    includeResults = true,
    includeVehicles = true,
    includeComments = true,
    includeHistory = true,
    fetched: FetchedChoice = ALL_FETCHED,
    signal?: AbortSignal,
  ): Promise<SavedMslab> {
    await this.assertMaySave(actor, id);
    return exportProject(
      { db: this.db, projects: this.projects, map: this.map, fetched: this.fetched },
      actor,
      id,
      includeRuns,
      includeMap,
      includeResults,
      includeVehicles,
      includeComments,
      includeHistory,
      fetched,
      signal,
    );
  }

  /**
   * Purpose: open a `.mslab` file as a new project owned by the caller. Never changes an existing project.
   * Inputs: the uploaded bytes. Output: the new project and what was left out.
   * The file is read and checked only in the sandboxed tool-runner; its drawings are checked again against the
   * editors' outlines here. Drawings of tools this MobSimLab lacks, plugins it does not have, and drawings saved
   * by a newer version of a tool are left out and listed in `skipped`.
   * Side effects: audit `project.created` and `project.imported` on the new project's chain.
   */
  async import(
    actor: ProjectActor,
    upload: Buffer | { file: string; bytes: number },
  ): Promise<ImportOutcome> {
    const bytes = { length: Buffer.isBuffer(upload) ? upload.length : upload.bytes };
    let newId: string;
    let skipped: string[];
    let migratedFrom: string | null;
    let queued: string[];
    try {
      ({ newId, skipped, migratedFrom, queued } = await this.tools.run(
        "mslab-read",
        upload,
        async (raw, scratch) => {
          const checked = await checkImport(this.db, raw, scratch);
          const newId = await saveImport(
            { db: this.db, projects: this.projects, fetched: this.fetched },
            actor,
            checked,
            bytes,
          );
          const jobs = await queueMapExtract(
            this.geodata,
            this.logger,
            actor,
            newId,
            checked.fetchedData,
            checked.skipped,
          );
          return { newId, skipped: checked.skipped, migratedFrom: checked.res.migratedFrom, queued: jobs };
        },
        readLimits(),
      ));
    } catch (e) {
      if (e instanceof ToolInputError)
        throw new BadRequestException(`This file cannot be opened: ${e.message}`);
      if (e instanceof ToolFailedError) {
        this.logger.warn(`mslab import failed: ${e.message}`);
        throw new BadRequestException("This file cannot be opened: it could not be read safely");
      }
      throw e;
    }
    return { project: await this.projects.get(actor, newId), skipped, migratedFrom, queued };
  }
}
