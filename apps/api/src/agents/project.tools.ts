import type { MslabContentsService } from "../mslab/contents";
import type { PluginsService } from "../plugins/plugins.service";
import type { ProjectsService } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import type { MslabService } from "../mslab/mslab.service";
import type { ProjectResultsService } from "../projects/results";
import { registerDepotTools } from "./depot.tools";
import { registerGisTools } from "./gis.tools";
import { registerPrefsTools } from "./prefs.tools";
import { registerChecksTools } from "./checks.tools";
import { registerStoryTools } from "./story.tools";
import { registerSchematicTools } from "./schematic.tools";
import { registerTablesTools } from "./tables.tools";
import { registerLayersTools } from "./layers.tools";
import { registerKitsTools } from "./kits.tools";
import { registerNoiseTools } from "./noise.tools";
import { registerLayoutTools } from "./layout.tools";
import { registerRailAcceptTools } from "./rail-accept.tools";
import { registerRailTools } from "./rail.tools";
import { registerCurveFixTools } from "./curve-fixes.tools";
import { registerStageTools } from "./stages.tools";
import { registerProjectEditTools, registerStreetLineTools } from "./project-edit.tools";
import { registerProjectReadTools, registerProjectResultTools } from "./project-read.tools";
import type { RunToolHost } from "./run.tools";

export { ProjectToolError } from "./project.host";
export {
  deliver,
  DRAWING_TEXT,
  exported,
  MAX_PAGE_ITEMS,
  MAX_PROJECT_FILE_BYTES,
  MAX_RESULT_TEXT,
  outline,
  page,
  pick,
  proposalAbout,
  RESULT_TEXT,
} from "./project-read.tools";

/**
 * Agent tools that read a project the way its members see it in MobSimLab (batch 1 of "agents can use every tool
 * of the app"): what the project has saved, each saved part (the railway, street lines, depots, fleet, zones,
 * preferences, Tables tab settings…), the results its tools worked out, its value history and its assumptions
 * report. Read only: every member may read, as in the web app (ProjectsService checks the role).
 */

/** What the project tools need besides the MCP server. */
export interface ProjectToolDeps {
  projects: ProjectsService;
  results: ProjectResultsService;
  contents: MslabContentsService;
  plugins: PluginsService;
  /** The Tables tab's calculations made on the server (get_cost_tables); absent: the tool is not offered. */
  projectRuns?: ProjectRunsService;
  /** This instance's public address (the GTFS feed's agency). */
  instanceUrl?: string;
  /** The project's Save as file (export_project_file); absent: the tool is not offered. */
  mslab?: MslabService;
}

/** Purpose: register the tools that read a project's saved data. */
export function registerProjectTools(h: RunToolHost, d: ProjectToolDeps): void {
  registerProjectReadTools(h, d);
  registerProjectEditTools(h, d);

  // ---- Street lines, as the street line tool draws them (batch 5) ----------------------------------
  const runs = d.projectRuns;
  if (runs) registerRailTools(h, { projectRuns: runs });
  if (runs) registerRailAcceptTools(h, { projectRuns: runs });
  if (runs) registerCurveFixTools(h, { projectRuns: runs });
  if (runs) registerStageTools(h, { projectRuns: runs });
  if (runs) registerLayoutTools(h, { projectRuns: runs });
  if (runs) registerDepotTools(h, { projectRuns: runs });
  if (runs) registerPrefsTools(h, { projectRuns: runs });
  if (runs) registerChecksTools(h, { projectRuns: runs });
  if (runs) registerSchematicTools(h, { projectRuns: runs });
  if (runs) registerTablesTools(h, { projectRuns: runs });
  if (runs) registerLayersTools(h, { projects: d.projects, projectRuns: runs });
  if (runs) registerKitsTools(h, { projectRuns: runs });
  if (runs) registerNoiseTools(h, { projectRuns: runs });
  registerGisTools(h, { projects: d.projects, ...(runs ? { projectRuns: runs } : {}) });
  registerStoryTools(h, { projects: d.projects });
  if (runs) registerStreetLineTools(h, { projectRuns: runs });

  registerProjectResultTools(h, d);
}
