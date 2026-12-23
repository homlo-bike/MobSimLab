import { z } from "zod";
import { DRAWING_KINDS, type DrawingKind } from "../projects/drawings";
import { AgentRefusal } from "./raw";

/** What the project tool files share: the project id and part kind schemas, and their refusal. */

export const projectId = z.uuid().describe("project id from list_projects");
export const drawingKinds = Object.keys(DRAWING_KINDS) as [DrawingKind, ...DrawingKind[]];

/** A part of a document could not be found, or a value is too large: the agent sees the message as a tool error. */
export class ProjectToolError extends AgentRefusal {}
