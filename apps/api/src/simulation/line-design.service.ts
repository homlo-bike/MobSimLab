import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE, type Database } from "../db/database";
import { type ProjectActor, ProjectsService } from "../projects/projects.service";
import { StreetNetworkService } from "../street-network/street-network.service";
import { newStreetLineEditor, streetLineDefaults } from "../agents/wasm";
import { tileOf } from "./road";
import {
  type DesignedLine,
  type DesignOption,
  endsName,
  isDesignResult,
  type LineDefaults,
  newScenario,
  nextLineColor,
  savedLine,
} from "./line-design";
import { type ProjectPrefs, projectValues } from "../agents/values";

/** Most scenarios a project keeps (apps/web `MAX_SCENARIOS`, the drawing's outline). */
export const MAX_SCENARIOS = 20;
/** Most street tiles loaded to route one designed line (about 12 km × 12 km at 50° N). */
export const MAX_LINE_TILES = 64;
/** Step along a line between the stops whose tiles are loaded, m (a zoom-14 tile is at least about 2.4 km). */
const TILE_STEP_M = 800;
/** Saves tried when someone else saves the scenarios at the same moment. */
const SAVE_TRIES = 3;

/** What saving options of a line design gave: the scenarios made, by option rank. */
export interface SavedOptions {
  scenarios: { id: string; name: string; option: number; lines: number; unrouted: number }[];
  /** The scenarios drawing's new version, so a window that has it open loads it. */
  version: number;
}

/** Routes a designed line on the streets: the router's view, or null when it could not be routed. */
export type LineRouter = (
  projectId: string,
  stops: [number, number][],
  profile: string,
  rules: string,
) => Promise<unknown>;

/** Purpose: the zoom-14 tiles under a line's stops and along the straight legs between them, at most `max`. */
export function stopTiles(stops: [number, number][], max = MAX_LINE_TILES): [number, number][] {
  const seen = new Map<string, [number, number]>();
  const add = (lon: number, lat: number) => {
    const t = tileOf(lon, lat);
    seen.set(`${t[0]}/${t[1]}`, t);
  };
  stops.forEach(([lon, lat], i) => {
    add(lon, lat);
    const next = stops[i + 1];
    if (!next) return;
    const dx = (next[0] - lon) * 111_320 * Math.cos((lat * Math.PI) / 180);
    const dy = (next[1] - lat) * 110_574;
    const steps = Math.ceil(Math.hypot(dx, dy) / TILE_STEP_M);
    for (let k = 1; k < steps; k++)
      add(lon + ((next[0] - lon) * k) / steps, lat + ((next[1] - lat) * k) / steps);
  });
  return [...seen.values()].slice(0, max);
}

/**
 * Saves options of a line design (ADR-0049) as Tables tab scenarios, for the web app's form and the agent
 * tools alike: each option becomes a copy of the project's railway and street lines with the option's lines
 * added (or, for a design from scratch, in place of the street lines), routed on the streets.
 */
@Injectable()
export class LineDesignService {
  private readonly log = new Logger("LineDesignService");
  /** Routes a line; replaced in tests. */
  router: LineRouter = (projectId, stops, profile, rules) => this.route(projectId, stops, profile, rules);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectsService,
    private readonly streets: StreetNetworkService,
  ) {}

  /**
   * Purpose: save options of a finished line design as scenarios. Owners and Editors.
   * Inputs: the project, the run, the ranks of the options (1 = best) and optional names, one per rank.
   * Output: the scenarios made and the scenarios drawing's new version.
   * Side effects: routes the options' lines on the streets (street tiles may be fetched) and saves the project's
   * `scenarios` drawing (audit `project.drawing_saved`; everyone with the project open loads it). 404 for no such
   * line design, 400 for an unknown option or a run without options, 409 when the project would keep more than
   * `MAX_SCENARIOS` scenarios.
   */
  async saveOptions(
    actor: ProjectActor,
    projectId: string,
    runId: string,
    ranks: number[],
    names: (string | undefined)[] = [],
  ): Promise<SavedOptions> {
    await this.projects.authorize(actor, projectId, "edit");
    const run = await this.db
      .selectFrom("simulation.run")
      .select(["kind", "result"])
      .where("project_id", "=", projectId)
      .where("id", "=", runId)
      .executeTakeFirst();
    if (!run || run.kind !== "line_design")
      throw new NotFoundException("no such line design in this project");
    const result = run.result;
    if (!isDesignResult(result) || !result.options.length)
      throw new BadRequestException("this line design has no options to save");
    const options = [...new Set(ranks)].map((rank) => {
      const o = result.options.find((x) => x.rank === rank);
      if (!o) throw new BadRequestException(`option ${rank} is not in this line design`);
      return o;
    });
    const drawings = await this.projects.drawings(actor, projectId);
    const prefs = drawings.preferences?.doc as ProjectPrefs | undefined;
    const mode = projectValues(prefs).modes[result.mode];
    const defaults = await streetLineDefaults(result.mode);
    const d: LineDefaults = {
      profile: JSON.parse(defaults.profile) as Record<string, unknown>,
      rules: JSON.parse(defaults.rules) as Record<string, unknown>,
      dwellS: mode.dwell_s,
      layoverMin: mode.layover_min,
    };
    const existing = ((drawings["street-lines"]?.doc as { lines?: unknown[] } | undefined)?.lines ?? []) as {
      color?: string | null;
    }[];
    const kept = result.keep_existing ? existing : [];
    const made: { option: DesignOption; name: string; lines: unknown[]; unrouted: number }[] = [];
    for (const [i, o] of options.entries()) {
      const used = kept.map((l) => l.color ?? null);
      const lines: unknown[] = [];
      let unrouted = 0;
      for (const l of o.lines) {
        const view = await this.routeOrNull(projectId, l, defaults);
        if (!view) unrouted++;
        const color = nextLineColor(used);
        used.push(color);
        lines.push(savedLine(l, endsName(view) ?? l.id, color, d, view));
      }
      made.push({
        option: o,
        name: names[i]?.trim() || `Line design option ${o.rank}`,
        lines: [...kept, ...lines],
        unrouted,
      });
    }
    for (let attempt = 1; ; attempt++) {
      const cur = await this.projects.drawings(actor, projectId, "scenarios");
      const scn = cur.scenarios;
      const list = ((scn?.doc as { scenarios?: unknown[] } | undefined)?.scenarios ?? []) as unknown[];
      if (list.length + made.length > MAX_SCENARIOS)
        throw new ConflictException(
          `the project keeps at most ${MAX_SCENARIOS} scenarios and has ${list.length}; delete some in the Tables tab first`,
        );
      const railway = (await this.projects.drawings(actor, projectId, "railway")).railway?.doc ?? null;
      const added = made.map((m) => ({ m, s: newScenario(m.name, railway, m.lines) }));
      try {
        const saved = await this.projects.saveDrawing(
          actor,
          projectId,
          "scenarios",
          { ...((scn?.doc as object | undefined) ?? {}), scenarios: [...list, ...added.map((a) => a.s)] },
          scn?.version ?? null,
        );
        return {
          scenarios: added.map(({ m, s }) => ({
            id: s.id as string,
            name: s.name as string,
            option: m.option.rank,
            lines: m.lines.length - kept.length,
            unrouted: m.unrouted,
          })),
          version: saved.version,
        };
      } catch (e) {
        // Someone saved the scenarios at the same moment: read them again and add to theirs.
        if (e instanceof ConflictException && attempt < SAVE_TRIES) continue;
        throw e;
      }
    }
  }

  /** Purpose: a designed line's route, or null (logged) when the streets or the router fail. */
  private async routeOrNull(
    projectId: string,
    l: DesignedLine,
    defaults: { profile: string; rules: string },
  ): Promise<unknown> {
    try {
      return await this.router(projectId, l.stops, defaults.profile, defaults.rules);
    } catch (e) {
      this.log.warn(`line design: line ${l.id} not routed: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  /** Purpose: route stops in order on the streets around them, as the street line tool does a new line. */
  private async route(
    projectId: string,
    stops: [number, number][],
    profile: string,
    rules: string,
  ): Promise<unknown> {
    const tiles = stopTiles(stops);
    const xmls = await Promise.all(tiles.map(([x, y]) => this.streets.tile(x, y, projectId)));
    const ed = await newStreetLineEditor();
    try {
      for (const xml of xmls) await ed.add_osm(xml);
      await ed.rebuild();
      await ed.set_settings(profile, rules);
      for (const [i, [lon, lat]] of stops.entries())
        await ed.insert_point(i, lon, lat, i === 0 || i === stops.length - 1 ? "end_stop" : "stop");
      const view = JSON.parse(await ed.view()) as { points?: unknown[] };
      return (view.points?.length ?? 0) === stops.length ? view : null;
    } finally {
      ed.free();
    }
  }
}
