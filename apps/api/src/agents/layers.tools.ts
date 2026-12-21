import { ConflictException } from "@nestjs/common";
import { z } from "zod";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import type { ProjectRunsService } from "../simulation/project-runs";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the GIS tab's other projects layers (#319): other projects the user can view, shown read-only
 * on the map as a snapshot of their network (lines, stops, depots, tracks), saved with this project (drawing kind
 * `other-projects`) until refreshed. The snapshot is taken by the bundle's `otherProjectSnapshot` as the tab does.
 */

/** A layers step refused for the agent. */
export class LayersToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const baseVersion = z
  .number()
  .int()
  .min(1)
  .nullable()
  .describe("the layers' version read_other_project_layers gave; null when none was saved");
const show = z
  .strictObject({
    lines: z.boolean().optional(),
    stops: z.boolean().optional(),
    depots: z.boolean().optional(),
    tracks: z.boolean().optional(),
  })
  .describe("which of the other project's elements show; each on unless switched off");

/** At most this many other projects at once (the API refuses more). */
const MAX_LAYERS = 10;

type Show = { lines: boolean; stops: boolean; depots: boolean; tracks: boolean };
interface Layer {
  projectId: string;
  name: string;
  show: Show;
  takenAt: string;
  snapshot: unknown;
  unavailable?: boolean;
}

/** What the layers tools need. */
export interface LayersToolDeps {
  projects: ProjectsService;
  projectRuns: ProjectRunsService;
}

/** Purpose: register the other projects layers tools. */
export function registerLayersTools(h: RunToolHost, d: LayersToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const stale = () =>
    new LayersToolError(
      "someone saved the other projects layers since base_version, so nothing was saved; read them again and redo it",
    );
  // `unavailable`: the person may not open that project, so its snapshot is not shown to them or their agent.
  const brief = (l: Layer) => ({
    project_id: l.projectId,
    name: l.name,
    show: l.show,
    taken_at: l.takenAt,
    ...(l.unavailable === true ? { unavailable: true } : {}),
  });

  /** Purpose: change the layers from the version read and save them. */
  const save = async (
    tool: string,
    project: string,
    base: number | null,
    change: (l: Layer[]) => Promise<Layer[]>,
  ) => {
    await d.projects.access(actor, project, "edit");
    const cur = (await d.projects.drawings(actor, project, "other-projects"))["other-projects"];
    if ((cur?.version ?? null) !== base) throw stale();
    const doc = (cur?.doc ?? { layers: [] }) as { layers?: Layer[] } & Record<string, unknown>;
    const layers = await change([...(doc.layers ?? [])]);
    try {
      const saved = await d.projects.saveDrawing(
        { ...actor, agent: { connectionId: h.connectionId, client: h.clientName, tool } },
        project,
        "other-projects",
        { ...doc, layers },
        base,
      );
      return {
        saved: true,
        kind: "other-projects",
        version: saved.version,
        previous_version: base,
        layers: layers.map(brief),
      };
    } catch (e) {
      if (e instanceof ConflictException) throw stale();
      throw e;
    }
  };
  const at = (layers: Layer[], other: string) => {
    const i = layers.findIndex((l) => l.projectId === other);
    if (i < 0) throw new LayersToolError(`project ${other} is not shown as a layer`);
    return i;
  };

  server.registerTool(
    "read_other_project_layers",
    {
      title: "Read other project layers",
      description:
        "The other projects the GIS tab shows read-only on this project's map: each with its name, which " +
        "elements show (lines, stops, depots, tracks) and when its snapshot was taken. The answer gives the " +
        "layers' version for changes.",
      inputSchema: { project_id: projectId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", async ({ project_id }: { project_id: string }) => {
      const cur = (await d.projects.drawings(actor, project_id, "other-projects"))["other-projects"];
      return {
        version: cur?.version ?? null,
        layers: ((cur?.doc as { layers?: Layer[] } | undefined)?.layers ?? []).map(brief),
      };
    }),
  );

  server.registerTool(
    "add_other_project_layer",
    {
      title: "Show another project as a layer",
      description:
        "Show another project you can view read-only on this project's map, as the GIS tab's Other projects does: " +
        "a snapshot of its lines, stops, depots and tracks is taken now and saved with this project. For a " +
        "project already shown, the snapshot is taken again (Refresh). At most 10. Owners and Editors.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        other_project_id: z.uuid().describe("the project to show, from list_projects"),
        show: show.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run(
      "project:write",
      (a: {
        project_id: string;
        base_version: number | null;
        other_project_id: string;
        show?: Partial<Show>;
      }) => {
        if (a.other_project_id === a.project_id)
          throw new LayersToolError("a project cannot show itself as another project's layer");
        return save("add_other_project_layer", a.project_id, a.base_version, async (layers) => {
          const i = layers.findIndex((l) => l.projectId === a.other_project_id);
          if (i < 0 && layers.length >= MAX_LAYERS)
            throw new LayersToolError(`at most ${MAX_LAYERS} other projects show at once`);
          const snap = await d.projectRuns.otherProjectSnapshot(actor, a.other_project_id);
          const layer: Layer = {
            projectId: a.other_project_id,
            name: snap.name,
            show: {
              lines: true,
              stops: true,
              depots: true,
              tracks: true,
              ...(i >= 0 ? layers[i]!.show : {}),
              ...a.show,
            },
            takenAt: new Date().toISOString(),
            snapshot: snap.snapshot,
          };
          if (i >= 0) layers[i] = layer;
          else layers.push(layer);
          return layers;
        });
      },
    ),
  );

  server.registerTool(
    "change_other_project_layer",
    {
      title: "Change another project's layer",
      description:
        "Choose which elements of another project's layer show (lines, stops, depots, tracks). Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, other_project_id: z.uuid(), show },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    run(
      "project:write",
      (a: {
        project_id: string;
        base_version: number | null;
        other_project_id: string;
        show: Partial<Show>;
      }) =>
        save("change_other_project_layer", a.project_id, a.base_version, async (layers) => {
          const i = at(layers, a.other_project_id);
          layers[i] = { ...layers[i]!, show: { ...layers[i]!.show, ...a.show } };
          return layers;
        }),
    ),
  );

  server.registerTool(
    "remove_other_project_layer",
    {
      title: "Remove another project's layer",
      description: "Stop showing another project on this project's map. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, other_project_id: z.uuid() },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run("project:write", (a: { project_id: string; base_version: number | null; other_project_id: string }) =>
      save("remove_other_project_layer", a.project_id, a.base_version, async (layers) => {
        layers.splice(at(layers, a.other_project_id), 1);
        return layers;
      }),
    ),
  );
}
