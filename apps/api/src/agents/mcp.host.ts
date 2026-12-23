import { z } from "zod";
import type { ScenarioDoc } from "./scenario";
import type { ScenarioRow } from "./scenarios.service";
import type { RunToolHost } from "./run.tools";

/** Who calls a scenario service, for its audit trail. */
export interface ScenarioActor {
  userId: string;
  connectionId: string;
  clientName: string;
  tool: string;
  requestId: string | null;
  role: RunToolHost["role"];
}

/** What the tool groups of buildMcpServer (mcp.tools.ts) get from it: the run handler and the scenario helpers. */
export interface McpToolHost extends RunToolHost {
  /** Purpose: the caller of a scenario service for one tool. */
  actor: (tool: string) => ScenarioActor;
  /** A scenario's document, with the values of the project it is linked to in use for the rest of the call. */
  scenario: (id: string, tool: string) => Promise<ScenarioRow>;
  /** Purpose: a scenario's document for reading, with its project's values in use. */
  doc: (id: string) => Promise<ScenarioDoc>;
}

/** A tool refused for missing scope or a bad request; shown to the agent as a tool error. */
export class ToolRefusal extends Error {}

export const scenarioId = z.string().uuid().describe("scenario id from list_scenarios or create_scenario");
export const demandPoints = z
  .array(z.object({ lon: z.number(), lat: z.number(), weight: z.number().min(0).optional() }))
  .max(20_000)
  .optional()
  .describe(
    "weighted demand points, e.g. residents per building or grid cell; without them the residents of the linked project's primary population layer, else walkable street length",
  );
