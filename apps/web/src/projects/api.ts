import type { SchematicThumb } from "../features/schematic/thumb";
import { loadVersionPreview, loadVersions, deleteOlderVersions, restoreVersion } from "./versions";
import { areaEstimator, projectAreaApi } from "../features/area/api";
import { setPluginRuntime } from "../plugins/code/context";
import type { PluginLimits } from "../plugins/code/runtime";
import type { ProjectPlugin } from "../plugins/registry";
import { backgroundHeaders, get, send } from "../session/api";
import { projectRuns } from "../features/capacity/server";
import { projectComments } from "../features/comments/api";
import { commentNoticesApi } from "../features/comments/notices";
import { agentChatApi } from "../features/agent-chat/chat";
import { projectDemandRuns } from "../features/demand/api";
import { projectLineDesigns } from "../features/line-design/api";
import { projectPopulation } from "../features/population/api";
import { projectRoadRuns } from "../features/road-sim/api";
import { projectResults } from "./results";
import { projectGeodata } from "../features/geodata/api";
import { projectCalendarRuns } from "../features/calendar-run/api";
import { projectSimulations } from "../features/sim-lab/api";
import { type DrawingKind, loadDrawings, saveDrawing } from "./drawings";
import { errorWithMsg, withApiMsg } from "../i18n/engine";
import { FETCHED_IDS, type FetchedId, type SavedDataId, type SavedDataRow } from "../workspace/savedFiles";
import { fitMslab, type MslabLimits, MslabTooLarge } from "./fitMslab";

/** English text of `api.projects.duplicate_running` (apps/api/src/i18n/messages.ts). */
const DUPLICATE_RUNNING =
  "a copy of this project is already being made; it shows in your projects when it is done";

export type ProjectRole = "owner" | "editor" | "commenter" | "viewer";

/**
 * Guard rules for agents' railway saves (apps/api/src/projects/rail-guard.ts): tracks agents may not change, the
 * most one agent save may move a switch (m) and the minutes after a person's railway save during which agents may
 * not save it. An empty list or null: that rule is off.
 */
export interface AgentRailGuard {
  protectedTracks: number[];
  maxSwitchMoveM: number | null;
  cooldownMin: number | null;
}

/** One project as `GET /api/projects` returns it. */
export interface Project {
  id: string;
  name: string;
  description: string;
  areaName: string | null;
  modes: string[];
  myRole: ProjectRole;
  /** True when the caller is not a member and sees the project only because it is public (read-only). */
  viaPublic: boolean;
  owner: { id: string; displayName: string | null };
  memberCount: number;
  /** Private: only members open it. Public: anyone signed in to this MobSimLab opens it read-only. */
  visibility: "private" | "public";
  /** The agents chat's shared tab is open to every member and their agents; absent from older servers. */
  agentChatShared?: boolean;
  /** The project's Owners let its Viewers comment; absent from older servers. */
  viewersComment?: boolean;
  /** The caller may comment on the project's objects (a Viewer too while Viewers may); absent from older servers. */
  canComment?: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  /** The network as the Schematic tab last drew it, for the card; absent or null until it has lines. */
  thumb?: SchematicThumb | null;
  /**
   * The project's country (ISO alpha-2) and where it came from: the first thing drawn, the area, or the planner;
   * null until one is found; absent from older servers.
   */
  country?: { code: string; source: "first_item" | "area" | "planner" } | null;
}

export interface Member {
  userId: string;
  displayName: string | null;
  email: string | null;
  role: ProjectRole;
}

/** Someone the share dialog suggests while the Owner types a name or e-mail. */
export interface MemberSuggestion {
  userId: string;
  displayName: string | null;
  email: string;
  picture: string | null;
}

/** Modes a project can plan for, grouped as the Create tab groups them. */
export const STREET_MODES = ["bus", "brt", "trolleybus", "intercity_bus"] as const;
export const RAIL_MODES = [
  "tram",
  "light_rail",
  "metro",
  "commuter_rail",
  "regional_rail",
  "intercity_rail",
  "high_speed_rail",
] as const;
export type Mode = (typeof STREET_MODES)[number] | (typeof RAIL_MODES)[number];

/** One recorded change of a project value (GET /api/projects/:id/value-history), newest first. */
export interface ValueHistoryEntry {
  seq: number;
  /** Assumption id, for example `mode.dwell_s.tram`. */
  id: string;
  /** "changed": the value changed; "reason": only a new reason was given. */
  kind: "changed" | "reason";
  /** The value before and after; a null value means the library's applies. */
  before: { value: number | null; reason: string | null };
  after: { value: number | null; reason: string | null };
  reason: string | null;
  at: string;
  by: { id: string; displayName: string | null } | null;
  /** The change came with the .mslab file the project was opened from: read-only, after the project's own. */
  fromFile?: boolean;
}

/** A project in the bin, as its Owner sees it: when it was deleted and when it is removed for good. */
export interface BinnedProject extends Project {
  deletedAt: string;
  purgeAt: string;
}

/** Where a project shows on the projects home. */
export type Shelf = "mine" | "shared" | "viewOnly" | "public";

/**
 * Purpose: the home shelf of a project: own projects, shared ones the caller can edit, read-only ones, and public
 * projects the caller is not a member of.
 */
export function shelfOf(p: Pick<Project, "myRole" | "viaPublic">): Shelf {
  if (p.viaPublic) return "public";
  if (p.myRole === "owner") return "mine";
  if (p.myRole === "editor") return "shared";
  return "viewOnly";
}

/** What the caller may do with a project, by role. */
export const can = {
  edit: (p: Pick<Project, "myRole">) => p.myRole === "owner" || p.myRole === "editor",
  manage: (p: Pick<Project, "myRole">) => p.myRole === "owner",
  comment: (p: Pick<Project, "myRole" | "canComment">) => p.canComment ?? p.myRole !== "viewer",
  /** Owners and Editors delete anyone's comments. */
  moderateComments: (p: Pick<Project, "myRole">) => p.myRole === "owner" || p.myRole === "editor",
};

/** One piece of the network for the buildings check: a line, a stop or station, or a street line's route. */
export interface ClashItem {
  kind: "line" | "point" | "route";
  level: "below" | "street" | "above";
  coords: [number, number][];
}

/** How the API found each building meets the network (GeoJSON, `clash` on each), and whether it read all of it. */
export interface BuildingClashes {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: { id: string; clash: "through" | "touching" | "under" | "near" };
    geometry: { type: "Polygon"; coordinates: [number, number][][] };
  }[];
  truncated?: boolean;
}

const base = "/api/projects";
const one = (id: string) => `${base}/${encodeURIComponent(id)}`;

/** How often the page asks how a copy is going, ms. */
const COPY_POLL_MS = 2_000;
/** Longest the page waits for a copy, ms; the server goes on, and the copy shows in the list when done. */
const COPY_MAX_WAIT_MS = 60 * 60 * 1000;

/**
 * Purpose: copy a project into a new one the caller owns. The server answers at once and makes the copy after
 * (`Prefer: respond-async`): copying a large project takes longer than a reverse proxy waits (Syria: 75-90 s
 * against the Webtop's 90 s), and a 504 there led people to try again and get two copies. A dropped poll is
 * tried again; a proxy timeout on the first request says the copy may still be made.
 * Inputs: the project's URL, the CSRF token, an optional name. Output: the copy. Throws with the server's message.
 */
async function duplicateProject(url: string, csrf: string, name?: string): Promise<Project> {
  const running = () => errorWithMsg(DUPLICATE_RUNNING, { key: "api.projects.duplicate_running" });
  const res = await fetch(`${url}/duplicate`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf, Prefer: "respond-async" },
    body: JSON.stringify(name ? { name } : {}),
  });
  type Answer = { project?: Project; job?: string; state?: string; message?: string | string[] };
  const body = (await res.json().catch(() => null)) as Answer | null;
  const fail = (b: Answer | null, status: number) => {
    const m = Array.isArray(b?.message) ? b.message.join("; ") : b?.message;
    return withApiMsg(new Error(m ?? `POST ${url}/duplicate failed: ${status}`), b);
  };
  if (!body) throw res.status === 504 ? running() : fail(null, res.status);
  if (!res.ok) throw fail(body, res.status);
  // An older server makes the copy before it answers.
  if (res.status !== 202 || !body.job) {
    if (!body.project) throw fail(body, res.status);
    return body.project;
  }
  const jobUrl = `${url}/duplicate/jobs/${encodeURIComponent(body.job)}`;
  const started = Date.now();
  let misses = 0;
  while (Date.now() - started < COPY_MAX_WAIT_MS) {
    await new Promise((r) => setTimeout(r, COPY_POLL_MS));
    let r: Response;
    try {
      r = await fetch(jobUrl, { credentials: "same-origin" });
    } catch (e) {
      if (++misses > 5) throw e;
      continue;
    }
    const b = (await r.json().catch(() => null)) as (Answer & { statusCode?: number }) | null;
    if (!r.ok || !b) {
      // A proxy hiccup or a restart: try again a few times; a job the server no longer knows ends the wait.
      if (r.status === 404 || ++misses > 5) throw fail(b, r.status);
      continue;
    }
    misses = 0;
    if (b.state === "done" && b.project) return b.project;
    if (b.state === "failed") throw fail(b, b.statusCode ?? 500);
  }
  throw running();
}

/** Thin client for the projects API. Every write sends the session's CSRF token. */
export function projectsApi(csrf: string) {
  return {
    list: (archived = false) =>
      get<{ projects: Project[] }>(archived ? `${base}?archived=true` : base).then((r) => r.projects),
    /** Public projects the caller is not a member of. */
    listPublic: () => get<{ projects: Project[] }>(`${base}?public=true`).then((r) => r.projects),
    get: (id: string) => get<{ project: Project }>(one(id)).then((r) => r.project),
    /**
     * The buildings the project's network comes near, touches or runs through (map helper layer), worked out by
     * the API from the OSM buildings under the network the map sends. `signal` cancels the request (the API stops
     * the check when nobody else waits for it).
     */
    buildingClashes: (id: string, body: { items: ClashItem[] }, signal?: AbortSignal) =>
      send<BuildingClashes>(
        "POST",
        `/api/street-network/building-clashes?project=${encodeURIComponent(id)}`,
        csrf,
        body,
        signal,
      ),
    create: (body: { name: string; areaName?: string | null; modes?: string[]; description?: string }) =>
      send<{ project: Project }>("POST", base, csrf, body).then((r) => r.project),
    update: (
      id: string,
      body: Partial<Pick<Project, "name" | "description" | "areaName" | "modes">> & {
        country?: string | null;
      },
    ) => send<{ project: Project }>("PATCH", one(id), csrf, body).then((r) => r.project),
    duplicate: (id: string, name?: string) => duplicateProject(one(id), csrf, name),
    archive: (id: string, archived: boolean) =>
      send<{ project: Project }>("POST", `${one(id)}/${archived ? "archive" : "unarchive"}`, csrf).then(
        (r) => r.project,
      ),
    remove: (id: string, confirmName: string) => send<{ ok: true }>("DELETE", one(id), csrf, { confirmName }),
    /** The projects in the bin the caller owns, newest deletion first. */
    listBin: () => get<{ projects: BinnedProject[] }>(`${base}?bin=true`).then((r) => r.projects),
    /** Bring a project back from the bin (Owners only). */
    restore: (id: string) =>
      send<{ project: Project }>("POST", `${one(id)}/restore`, csrf).then((r) => r.project),
    members: (id: string) => get<{ members: Member[] }>(`${one(id)}/members`).then((r) => r.members),
    /** People of this instance to suggest while the Owner types (at least 2 characters), at most 8. */
    memberSuggestions: (id: string, q: string) =>
      get<{ people: MemberSuggestion[] }>(`${one(id)}/member-suggestions?q=${encodeURIComponent(q)}`).then(
        (r) => r.people,
      ),
    addMember: (id: string, email: string, role: Exclude<ProjectRole, "owner">) =>
      send<{ members: Member[] }>("POST", `${one(id)}/members`, csrf, { email, role }).then((r) => r.members),
    setRole: (id: string, userId: string, role: Exclude<ProjectRole, "owner">) =>
      send<{ members: Member[] }>("PUT", `${one(id)}/members/${encodeURIComponent(userId)}`, csrf, {
        role,
      }).then((r) => r.members),
    removeMember: (id: string, userId: string) =>
      send<{ ok: true }>("DELETE", `${one(id)}/members/${encodeURIComponent(userId)}`, csrf),
    /** Make a project public (after the Owner confirmed the licence notice) or private again. Owners only. */
    setVisibility: (id: string, visibility: Project["visibility"]) =>
      send<{ project: Project }>("PUT", `${one(id)}/visibility`, csrf, {
        visibility,
        ...(visibility === "public" && { licenceAccepted: true }),
      }).then((r) => r.project),
    /** Let the project's Viewers comment on its objects, or stop them. Owners only. */
    setViewersComment: (id: string, allowed: boolean) =>
      send<{ project: Project }>("PUT", `${one(id)}/viewers-comment`, csrf, { allowed }).then(
        (r) => r.project,
      ),
    /** The project's guard rules for agents' railway saves (every member reads them). */
    agentRailGuard: (id: string) =>
      get<{ rules: AgentRailGuard }>(`${one(id)}/agent-rail-guard`).then((r) => r.rules),
    /** Set the project's guard rules for agents' railway saves. Owners only. */
    setAgentRailGuard: (id: string, rules: AgentRailGuard) =>
      send<{ rules: AgentRailGuard }>("PUT", `${one(id)}/agent-rail-guard`, csrf, rules).then((r) => r.rules),
    /** The plugins the project can use, with whether each is on (ADR-0036 §9). */
    plugins: (id: string) =>
      get<{ plugins?: ProjectPlugin[]; limits?: PluginLimits }>(`${one(id)}/plugins`).then((r) => {
        // The Admins' limits for plugin code, which the browser's plugin host runs with.
        if (r.limits) setPluginRuntime({ limits: r.limits });
        return r.plugins ?? [];
      }),
    /** Turn a plugin on or off for the project (Owners), pinning the version of an installed plugin. */
    setPlugin: (id: string, pluginId: string, enabled: boolean, version?: string) =>
      send<{ plugins: ProjectPlugin[] }>(
        "PUT",
        `${one(id)}/plugins/${encodeURIComponent(pluginId)}`,
        csrf,
        version ? { enabled, version } : { enabled },
      ).then((r) => r.plugins),
    /** The change history of the project's values, newest first; `before` is a `seq`, for the next page. */
    valueHistory: (id: string, opts: { before?: number; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.before !== undefined) q.set("before", String(opts.before));
      if (opts.limit !== undefined) q.set("limit", String(opts.limit));
      const qs = q.toString();
      return get<{ history?: ValueHistoryEntry[] }>(`${one(id)}/value-history${qs ? `?${qs}` : ""}`).then(
        (r) => r.history ?? [],
      );
    },
    /**
     * The history of changed values the project was opened with from a `.mslab` file (read-only), newest first,
     * in the shape of `valueHistory`; empty for a project not opened from a file.
     */
    fileValueHistory: (id: string) =>
      get<{
        history?: (Omit<ValueHistoryEntry, "seq" | "by" | "fromFile"> & {
          n: number;
          byName: string | null;
        })[];
      }>(`${one(id)}/value-history/file`).then((r) =>
        (r.history ?? []).map((h): ValueHistoryEntry => ({
          seq: -1 - h.n,
          id: h.id,
          kind: h.kind,
          before: h.before,
          after: h.after,
          reason: h.reason,
          at: h.at,
          by: h.byName ? { id: "", displayName: h.byName } : null,
          fromFile: true,
        })),
      ),
    /** Have the server make the `.mslab` file at `url` (from `mslabUrl`) and wait until it is ready. */
    prepareMslab: (url: string, signal?: AbortSignal) => prepareMslab(url, csrf, signal),
    /**
     * Where to download the project as a `.mslab` file (ADR-0021), with or without its simulation runs, and with
     * or without the map data of its area for the static viewer, and without the results or own vehicles when the
     * Saved project files choices leave them out.
     */
    mslabUrl: (
      id: string,
      runs: boolean,
      map = false,
      more: {
        results?: boolean;
        vehicles?: boolean;
        comments?: boolean;
        history?: boolean;
        /** Kinds of fetched and imported data to leave out (false); the others are in the file. */
        fetched?: Partial<Record<FetchedId, boolean>>;
      } = {},
    ) => {
      const q = [
        runs && "runs=true",
        map && "map=true",
        more.results === false && "results=false",
        more.vehicles === false && "vehicles=false",
        more.comments === false && "comments=false",
        more.history === false && "history=false",
        ...FETCHED_IDS.map((id) => more.fetched?.[id] === false && `${id}=false`),
      ]
        .filter(Boolean)
        .join("&");
      return `${one(id)}/mslab${q ? `?${q}` : ""}`;
    },
    /** What the project holds of each kind of data a `.mslab` file can carry: size, date and source. */
    mslabContents: (id: string) =>
      get<{ rows?: SavedDataRow[] }>(`${one(id)}/mslab/contents`).then((r) => r.rows ?? []),
    /** Open a `.mslab` file as a new project owned by the caller; `skipped` lists what was left out. */
    importMslab: (file: Blob) => importMslab(csrf, file),
    drawings: (id: string, kind?: DrawingKind) => loadDrawings(id, kind),
    saveDrawing: <T>(id: string, kind: DrawingKind, doc: T, baseVersion: number | null) =>
      saveDrawing(csrf, id, kind, doc, baseVersion),
    /** Kept versions of a part, a railway version's map preview, and restoring one (version history). */
    versions: (id: string, kind: DrawingKind, before?: number) => loadVersions(id, kind, before),
    versionPreview: (id: string, version: number) => loadVersionPreview(id, version),
    restoreVersion: (id: string, kind: DrawingKind, version: number, baseVersion: number | null) =>
      restoreVersion(csrf, id, kind, version, baseVersion),
    /** Delete a part's versions except the current one (Owners); resolves to how many were deleted. */
    deleteOlderVersions: (id: string, kind: DrawingKind) => deleteOlderVersions(csrf, id, kind),
    /** The project's simulation runs on the background worker, saved with the project. */
    runs: (id: string) => projectRuns(id, csrf),
    /** The project's road simulation runs (SUMO) on the background worker, with their replays. */
    roadRuns: (id: string) => projectRoadRuns(id, csrf),
    /** Results the project's tools worked out, saved with it (noise map, walk coverage…). */
    results: (id: string) => projectResults(id),
    /** The project's OpenStreetMap and elevation imports (GIS tab, Map data). */
    geodata: (id: string) => projectGeodata(id, csrf),
    /** The project's calendar runs: many years, one date or a row of dates (ADR-0020). */
    calendarRuns: (id: string) => projectCalendarRuns(id, csrf),
    /** The project's simulations of the Sim Lab's Test tab, with their saved replay parts. */
    simulations: (id: string) => projectSimulations(id, csrf),
    /** The project's demand model runs (AequilibraE) on the background worker, with their OD matrices. */
    demandRuns: (id: string) => projectDemandRuns(id, csrf),
    /** The project's line designs (ADR-0049): lines and headways designed from a demand run, saved as scenarios. */
    lineDesigns: (id: string) => projectLineDesigns(id, csrf),
    /** The project's population layers (GIS tab): imports, uploads, the layer the project uses. */
    population: (id: string) => projectPopulation(id, csrf),
    /** Comments on the project's objects: threads, replies, resolving. */
    comments: (id: string) => projectComments(id, csrf),
    /** The new comments and replies on the caller's projects, for the bell. */
    commentNotices: () => commentNoticesApi(csrf),
    /** The person's chat with their AI agents in the project (the console's Agents tab). */
    agentChat: (id: string) => agentChatApi(id, csrf),
    /** The project area from OpenStreetMap regions, and the imports its saving queues. */
    area: (id: string) => projectAreaApi(id, csrf),
    /** What a drawn area would hold, before the project exists (New project, Select area). */
    estimateArea: areaEstimator(csrf),
  };
}
export type ProjectsApi = ReturnType<typeof projectsApi>;

/** How often the app asks how opening a file is going, ms. */
const IMPORT_POLL_MS = 3000;
/** How often the app asks whether a `.mslab` file being saved is ready, ms. */
const MSLAB_POLL_MS = 2000;
/** Longest the app waits for a file to be made, s: past the server's own 30-minute limit, so it is a last resort. */
const MSLAB_MAX_WAIT_S = 35 * 60;

/**
 * Purpose: wait for an import the server goes on with after answering. A failed request while waiting (the
 * connection dropped, the proxy timed out) is tried again; only the server's own answer ends the wait.
 * Output: the outcome as the import would have answered it.
 */
async function importJob(job: string): Promise<{
  body: { project?: Project; skipped?: string[]; queued?: string[]; message?: string | string[] };
  ok: boolean;
  status: number;
}> {
  let misses = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, IMPORT_POLL_MS));
    const r = await fetch(`${base}/import/jobs/${encodeURIComponent(job)}`, {
      credentials: "same-origin",
      ...backgroundHeaders(),
    }).catch(() => null);
    if (!r || r.status >= 500) {
      // About ten minutes without an answer: the server is gone.
      if (++misses > 200) return { body: {}, ok: false, status: r?.status ?? 0 };
      continue;
    }
    misses = 0;
    const b = (await r.json().catch(() => ({}))) as {
      state?: string;
      statusCode?: number;
      project?: Project;
      message?: string | string[];
    };
    if (!r.ok) return { body: b, ok: false, status: r.status };
    if (b.state === "done") return { body: b, ok: true, status: 200 };
    if (b.state === "failed") return { body: b, ok: false, status: b.statusCode ?? 500 };
  }
}

/**
 * Purpose: upload a `.mslab` file as the raw request body. A file larger than this MobSimLab opens is sent
 * without its largest downloadable data (fitMslab.ts). Output: the new project, what the server left out, the
 * kinds of data a job is still bringing in from the file ("osm"), and the kinds left out because the file was
 * too large.
 */
async function importMslab(
  csrf: string,
  original: Blob,
): Promise<{
  project: Project;
  skipped: string[];
  queued: string[];
  tooLarge: SavedDataId[];
  maxBytes: number | null;
}> {
  // An older server has no limits to tell: the file goes as it is.
  const limits = await fetch(`${base}/import/limits`, { credentials: "same-origin" })
    .then((r) => (r.ok ? (r.json() as Promise<MslabLimits>) : null))
    .catch(() => null);
  let file = original;
  let tooLarge: SavedDataId[] = [];
  if (limits && typeof limits.maxBytes === "number") {
    try {
      ({ file, leftOut: tooLarge } = await fitMslab(original, limits));
    } catch (e) {
      if (e instanceof MslabTooLarge)
        throw new Error(`This file cannot be opened: ${e.message}`, { cause: e });
      throw e;
    }
  }
  // The server answers at once and goes on opening the file: a large file takes minutes, longer than a reverse
  // proxy waits for an answer. An older server answers when it is done.
  const res = await fetch(`${base}/import`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/octet-stream", "X-CSRF-Token": csrf, Prefer: "respond-async" },
    body: file,
  });
  type Answer = {
    project?: Project;
    skipped?: string[];
    queued?: string[];
    message?: string | string[];
    job?: string;
    state?: "running" | "done" | "failed";
  };
  let body = (await res.json().catch(() => ({}))) as Answer;
  let ok = res.ok;
  let status = res.status;
  if (res.status === 202 && body.job) ({ body, ok, status } = await importJob(body.job));
  if (!ok || !body.project) {
    const m = Array.isArray(body.message) ? body.message.join("; ") : body.message;
    throw withApiMsg(new Error(m ?? `POST ${base}/import failed: ${status}`), body);
  }
  return {
    project: body.project,
    skipped: body.skipped ?? [],
    queued: body.queued ?? [],
    tooLarge,
    maxBytes: limits?.maxBytes ?? null,
  };
}

/** What a save of a `.mslab` file gives: a link the browser downloads, or the file itself. */
export type PreparedMslab = { url: string } | { blob: Blob; name: string };

/**
 * Purpose: have the server make a `.mslab` file (`mslabUrl`) and wait until it is ready, so a failure can be
 * shown before anything is downloaded. The server answers at once and makes the file after (with map data it
 * takes minutes, longer than a reverse proxy waits); a failed request while waiting (dropped connection, proxy
 * timeout) is tried again. Inputs: the file's URL and a signal that stops the wait.
 * Output: the link to download the finished file from (the browser saves it to disk itself), or, from a server
 * that made the file in its first answer, the file. Throws with the server's message (and its message key, for
 * the app language), or with the HTTP status when the answer is not JSON.
 */
export async function prepareMslab(url: string, csrf: string, signal?: AbortSignal): Promise<PreparedMslab> {
  const res = await fetch(url, { credentials: "same-origin", headers: { Prefer: "respond-async" }, signal });
  const fail = (body: { message?: string | string[] }, status: number) => {
    const m = Array.isArray(body.message) ? body.message.join("; ") : body.message;
    return withApiMsg(new Error(m ?? `HTTP ${status}`), body);
  };
  if (!res.ok) throw fail((await res.json().catch(() => ({}))) as { message?: string }, res.status);
  if (res.status !== 202)
    return { blob: await res.blob(), name: mslabFileName(res.headers.get("content-disposition")) };
  const { job } = (await res.json()) as { job: string };
  const jobUrl = `${url.split("?")[0]}/jobs/${encodeURIComponent(job)}`;
  // Cancelled: the server stops waiting for the file and removes it, so a new save is not refused meanwhile.
  const cancel = () =>
    void fetch(jobUrl, {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "X-CSRF-Token": csrf },
      keepalive: true,
    }).catch(() => undefined);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await waitForMslab(jobUrl, fail, signal);
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

/** Purpose: wait for a save job to end. Output: where to download its file; throws when it failed or took too long. */
async function waitForMslab(
  jobUrl: string,
  fail: (body: { message?: string | string[] }, status: number) => Error,
  signal?: AbortSignal,
): Promise<PreparedMslab> {
  const started = Date.now();
  let misses = 0;
  for (;;) {
    if (Date.now() - started > MSLAB_MAX_WAIT_S * 1000) throw new Error("HTTP 504");
    await new Promise<void>((ok, no) => {
      if (signal?.aborted) return no(signal.reason);
      const stop = () => {
        clearTimeout(timer);
        no(signal!.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", stop);
        ok();
      }, MSLAB_POLL_MS);
      signal?.addEventListener("abort", stop, { once: true });
    });
    const r = await fetch(jobUrl, { credentials: "same-origin", signal, ...backgroundHeaders() }).catch(
      (e) => {
        if (signal?.aborted) throw e;
        return null;
      },
    );
    if (!r || r.status >= 500) {
      // About ten minutes without an answer: the server is gone.
      if (++misses > 300) throw new Error(`HTTP ${r?.status ?? 0}`);
      continue;
    }
    misses = 0;
    const b = (await r.json().catch(() => ({}))) as { state?: string; statusCode?: number; message?: string };
    if (!r.ok) throw fail(b, r.status);
    if (b.state === "done") return { url: `${jobUrl}/file` };
    if (b.state === "failed") throw fail(b, b.statusCode ?? 500);
  }
}

/** Purpose: the file name in a Content-Disposition header (`filename*` first, then `filename`). */
function mslabFileName(disposition: string | null): string {
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "")?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim());
    } catch {
      // A broken encoding: the plain name below.
    }
  }
  const plain = /filename="([^"]+)"/i.exec(disposition ?? "")?.[1];
  return plain || "project.mslab";
}
