import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tool for the Checks panel (the notifications button's checks): the street line, railway and depot tools'
 * findings of a project's saved drawings, each with the design rule it belongs to and shown as the project's rule
 * settings (Project preferences → Design rules) want it, through the bundle's `designChecks`
 * (`apps/web/src/server/designChecks.ts`).
 */

const projectId = z.uuid().describe("project id from list_projects");

/** Most findings one check_design_rules answer gives. */
export const MAX_CHECK_FINDINGS = 1000;

/** What the check tool needs. */
export interface ChecksToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the design checks tool. */
export function registerChecksTools(h: RunToolHost, d: ChecksToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };

  server.registerTool(
    "check_design_rules",
    {
      title: "Check design rules",
      description:
        "The Checks panel for a project's saved street lines, railway and depots, as the tools check them, and the " +
        "stop spacing of every line against its mode's range, and the project's own design rules (custom_rules): each " +
        "finding with the line, depot or railway element it is about, where it is, and the design rule it belongs " +
        "to (curve radius, gradient, platform length, signal spacing, dedicated lanes, line directness, swept " +
        "path…). The depots part also lists the Vehicle homes: a line whose vehicles find no depot (for example " +
        "every depot that fits is full), a chosen depot that fails a check, a line split over depots. Findings are shown as the project's rule settings want them: a rule turned off is left out " +
        "(include_off lists them), and a rule set to error, warning or recommendation shows with that severity " +
        "(found_as gives the tool's own). The answer also lists the rules for the project's modes with their " +
        "setting, guideline citation and sources. Use line for one street line; swept also checks street lines' " +
        "swept paths at their turns and stops, which loads street tiles (best with line). Change the settings " +
        "with set_project_values' checks. A street line finding's point is the point's position in the line's points, " +
        "counted from 0 as read_project_data's path counts; the finding's text counts points from 1, as the panel does. " +
        "Findings come errors first, the first 300 unless from and count ask for another piece; the answer gives " +
        "their total and next_from while more follow. A change of the drawings (an accepted finding, a fix) changes " +
        "the list, so read from 0 again after one: next_from from before the change skips findings.",
      inputSchema: {
        project_id: projectId,
        parts: z
          .array(z.enum(["street_lines", "railway", "depots", "stop_spacing", "custom_rules"]))
          .min(1)
          .optional()
          .describe("the tools to check; default all"),
        line: z.string().max(120).optional().describe("only this street line, by id or name"),
        swept: z.boolean().optional(),
        include_off: z.boolean().optional(),
        from: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("the position of the first finding to give (default 0)"),
        count: z
          .number()
          .int()
          .min(1)
          .max(MAX_CHECK_FINDINGS)
          .optional()
          .describe(`how many findings to give from from (at most ${MAX_CHECK_FINDINGS}; default 300)`),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(
      "project:read",
      (a: {
        project_id: string;
        parts?: string[];
        line?: string;
        swept?: boolean;
        include_off?: boolean;
        from?: number;
        count?: number;
      }) => {
        const { project_id, ...ask } = a;
        return d.projectRuns.designChecks(actor, project_id, ask);
      },
    ),
  );
}
