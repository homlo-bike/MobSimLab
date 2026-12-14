import { ConflictException } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import { AgentRefusal } from "./raw";
import type { RunToolHost } from "./run.tools";

/**
 * Agent tools for the Story tab (#290): the story map's chapters, each with a title, a text, the map view it moves
 * to and the map layer list it shows, read and changed as the Story panel does and saved as the project's `story`
 * drawing from the version read.
 */

/** A story step refused for the agent. */
export class StoryToolError extends AgentRefusal {}

const projectId = z.uuid().describe("project id from list_projects");
const baseVersion = z
  .number()
  .int()
  .min(1)
  .nullable()
  .describe("the story's version read_story gave; null when the project has no story yet");

/** Limits of the drawing's outline (apps/api/src/projects/drawings.ts). */
const MAX_CHAPTERS = 100;

const view = z.strictObject({
  center: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).describe("[lon, lat]"),
  zoom: z.number().min(0).max(24),
  bearing: z.number().min(-360).max(360).optional().describe("degrees from north, clockwise; default 0"),
  pitch: z.number().min(0).max(85).optional().describe("degrees from looking straight down; default 0"),
});

const layers = z
  .strictObject({
    visible: z.record(z.string().max(120), z.boolean()).optional(),
    opacity: z.record(z.string().max(120), z.number().min(0).max(1)).optional(),
    order: z.array(z.string().max(120)).max(200).optional(),
    blend: z
      .record(z.string().max(120), z.enum(["normal", "multiply", "screen", "darken", "lighten", "add"]))
      .optional(),
    day: z.record(z.string().max(120), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  })
  .describe(
    "the Map layers panel's list as the chapter shows it: switches changed from their default (visible), " +
      "opacity, order (top first), blend and day of imagery rows. Row ids: base:map, base:labels, bm-<basemap " +
      "id>; stops, stations, serviceLines, tracks, depots, vehicles, streetSetups, regions; bridges, markings, " +
      "lanes, junctions, streets, tunnels; the tools' overlays; errors, warnings. Copy one from read_story",
  );

interface Chapter {
  id: string;
  title: string;
  text: string;
  /** Absent: the chapter leaves the map where it is. */
  view?: { center: [number, number]; zoom: number; bearing: number; pitch: number };
  layers: Record<string, unknown>;
}
type StoryDoc = { chapters: Chapter[] } & Record<string, unknown>;

/** What the story tools need. */
export interface StoryToolDeps {
  projects: ProjectsService;
}

/** Purpose: a chapter by id, or by its title when no other chapter has it. */
function chapterAt(chapters: readonly Chapter[], key: string): number {
  const byId = chapters.findIndex((c) => c.id === key);
  if (byId >= 0) return byId;
  const k = key.trim().toLowerCase();
  const byTitle = chapters.flatMap((c, i) => (c.title.trim().toLowerCase() === k ? [i] : []));
  if (byTitle.length === 1) return byTitle[0]!;
  throw new StoryToolError(
    byTitle.length > 1
      ? `several chapters are called ${key}; use the chapter's id`
      : `no chapter ${key}; the story's chapters: ${chapters.map((c) => `${c.id} (${c.title})`).join(", ") || "none"}`,
  );
}

/** Purpose: register the Story tab's tools. */
export function registerStoryTools(h: RunToolHost, d: StoryToolDeps): void {
  const { server, run } = h;
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const as = (tool: string): ProjectActor => ({
    ...actor,
    agent: { connectionId: h.connectionId, client: h.clientName, tool },
  });
  const stale = () =>
    new StoryToolError(
      "someone saved the story since base_version, so nothing was saved; read_story again and redo it",
    );

  /** Purpose: change the story from the version read and save it. */
  const save = async (
    tool: string,
    project: string,
    base: number | null,
    change: (chapters: Chapter[]) => Chapter[],
  ) => {
    await d.projects.access(actor, project, "edit");
    const cur = (await d.projects.drawings(actor, project, "story")).story;
    if ((cur?.version ?? null) !== base) throw stale();
    const doc = (cur?.doc ?? { chapters: [] }) as StoryDoc;
    const chapters = change([...(doc.chapters ?? [])]);
    try {
      const saved = await d.projects.saveDrawing(as(tool), project, "story", { ...doc, chapters }, base);
      return {
        saved: true,
        kind: "story",
        version: saved.version,
        previous_version: base,
        chapters: chapters.map((c, i) => ({ id: c.id, position: i + 1, title: c.title })),
      };
    } catch (e) {
      if (e instanceof ConflictException) throw stale();
      throw e;
    }
  };

  server.registerTool(
    "read_story",
    {
      title: "Read story",
      description:
        "The Story tab's story map: its chapters in order, each with its id, title, text (blank lines start a new " +
        "paragraph), the map view it moves to and the map layers it shows. The answer gives the story's version " +
        "for changes; view_map shows what a chapter's view looks at.",
      inputSchema: { project_id: projectId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run("project:read", async ({ project_id }: { project_id: string }) => {
      const cur = (await d.projects.drawings(actor, project_id, "story")).story;
      const chapters = ((cur?.doc as StoryDoc | undefined)?.chapters ?? []).map((c, i) => ({
        position: i + 1,
        ...c,
      }));
      return { version: cur?.version ?? null, chapters };
    }),
  );

  server.registerTool(
    "set_story_chapter",
    {
      title: "Add or change a story chapter",
      description:
        "Add a chapter to the story map, or change one (by id or title), as the Story panel does: its title, its " +
        "text, the map view it moves to, the map layers it shows, and its position (1 is first). A new chapter " +
        "needs title and view; without layers it shows the layers of the chapter before it. Owners and Editors; " +
        "saves the story as a new version.",
      inputSchema: {
        project_id: projectId,
        base_version: baseVersion,
        chapter: z.string().max(200).optional().describe("the chapter to change; absent: add one"),
        title: z.string().max(200).optional(),
        text: z.string().max(5000).optional(),
        view: view.optional(),
        layers: layers.optional(),
        position: z.number().int().min(1).max(MAX_CHAPTERS).optional(),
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
      async (a: {
        project_id: string;
        base_version: number | null;
        chapter?: string;
        title?: string;
        text?: string;
        view?: z.infer<typeof view>;
        layers?: z.infer<typeof layers>;
        position?: number;
      }) => {
        const v = a.view && { bearing: 0, pitch: 0, ...a.view };
        return save("set_story_chapter", a.project_id, a.base_version, (chapters) => {
          let at: number;
          let ch: Chapter;
          if (a.chapter === undefined) {
            if (chapters.length >= MAX_CHAPTERS)
              throw new StoryToolError(`a story has at most ${MAX_CHAPTERS} chapters`);
            if (a.title === undefined || !v) throw new StoryToolError("a new chapter needs title and view");
            at = chapters.length;
            ch = {
              id: `ch-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`,
              title: a.title,
              text: a.text ?? "",
              view: v,
              layers: a.layers ?? chapters[chapters.length - 1]?.layers ?? {},
            };
            chapters.push(ch);
          } else {
            at = chapterAt(chapters, a.chapter);
            ch = {
              ...chapters[at]!,
              ...(a.title !== undefined ? { title: a.title } : {}),
              ...(a.text !== undefined ? { text: a.text } : {}),
              ...(v ? { view: v } : {}),
              ...(a.layers ? { layers: a.layers } : {}),
            };
            chapters[at] = ch;
          }
          if (a.position !== undefined) {
            chapters.splice(at, 1);
            chapters.splice(Math.min(a.position - 1, chapters.length), 0, ch);
          }
          return chapters;
        });
      },
    ),
  );

  server.registerTool(
    "remove_story_chapter",
    {
      title: "Remove story chapter",
      description:
        "Remove a chapter (by id or title) from the story map, as the Story panel's Delete does. Owners and Editors.",
      inputSchema: { project_id: projectId, base_version: baseVersion, chapter: z.string().max(200) },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    run("project:write", (a: { project_id: string; base_version: number | null; chapter: string }) =>
      save("remove_story_chapter", a.project_id, a.base_version, (chapters) => {
        chapters.splice(chapterAt(chapters, a.chapter), 1);
        return chapters;
      }),
    ),
  );
}
