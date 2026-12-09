import { z } from "zod";
import type { ProjectActor } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import type { RunToolHost } from "./run.tools";

/**
 * The GIS tab's Noise map for agents (ADR-0038): worked out by the bundle's `noiseMap` with the panel's own
 * calculation, and kept with the project as the panel keeps it, so the page shows it and the saved result
 * "noise" reads it.
 */

/** What the noise tool needs. */
export interface NoiseToolDeps {
  projectRuns: ProjectRunsService;
}

/** Purpose: register the noise map tool. */
export function registerNoiseTools(h: RunToolHost, d: NoiseToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  server.registerTool(
    "compute_noise_map",
    {
      title: "Compute the noise map",
      description:
        "Work out the GIS tab's Noise map as its Calculate does: L_den and L_night from the street lines, railway " +
        "and cable car and ferry lines of the current design or a Tables tab scenario, at the planned (headways), " +
        "timetabled (the day's trips) or simulated (a finished road run's vehicles) level, optionally compared to " +
        "another scenario on the same grid. With buildings, the OpenStreetMap buildings screen the sound and the " +
        "people in them are counted by the Directive's reporting bands; terrain shapes the map unless switched " +
        "off. The map is kept with the project, replacing the one before, so the page shows it. The answer gives " +
        "each band's distances, the exposure table, the change between the two designs and the panel's notes. " +
        "Owners and Editors.",
      inputSchema: {
        project_id: z.uuid().describe("project id from list_projects"),
        level: z.enum(["planned", "timetabled", "simulated"]),
        scenario: z
          .string()
          .max(120)
          .optional()
          .describe('"current" (default) or a scenario id from the "scenarios" drawing'),
        compare: z
          .string()
          .max(120)
          .nullable()
          .optional()
          .describe('a scenario id or "current" to compare to'),
        buildings: z
          .boolean()
          .optional()
          .describe("screen with OpenStreetMap buildings and count people (default off)"),
        terrain: z.boolean().optional().describe("use the terrain (default on)"),
        run_ids: z
          .tuple([z.string().max(60), z.string().max(60)])
          .optional()
          .describe(
            'simulated level: the road run of the design and of the one compared to ("" when none), from list_runs',
          ),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    run(
      "project:write",
      (a: {
        project_id: string;
        level: string;
        scenario?: string;
        compare?: string | null;
        buildings?: boolean;
        terrain?: boolean;
        run_ids?: [string, string];
      }) => {
        const { project_id, ...ask } = a;
        return d.projectRuns.noiseMap(
          {
            ...actor,
            agent: { connectionId: h.connectionId, client: h.clientName, tool: "compute_noise_map" },
          },
          project_id,
          ask,
        );
      },
    ),
  );
}
