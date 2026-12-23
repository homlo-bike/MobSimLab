import { get, send } from "../../session/api";

/**
 * Objects a comment can be on (apps/api/src/comments/comments.service.ts). The last three are placed on the map:
 * a map pin, an OpenStreetMap street (id: the way id) and a junction (id: its OSM node ids, smallest first, joined
 * by commas); their threads keep the point they are at. A simulation of the Sim Lab (`simulation-run`, the run's
 * id) has its threads on its page; they are deleted with the run.
 */
export type CommentObjectType =
  | "station"
  | "track"
  | "switch"
  | "signal"
  | "street-line"
  | "service-line"
  | "depot"
  | "map-pin"
  | "street"
  | "junction"
  | "simulation-run";

/** Objects placed on the map: a new thread on one sends the point it is at. */
export const PLACED_TYPES: readonly CommentObjectType[] = ["map-pin", "street", "junction"];

/** A point, WGS84 longitude and latitude. */
export type CommentPoint = [number, number];

/** Where a new thread on a map pin, street or junction is, and the name it is listed by. */
export interface CommentPlace {
  at: CommentPoint;
  label?: string;
}

/**
 * A thread's status: open; resolved (dealt with); dismissed (closed without action); archived (hidden from its
 * object, still listed in the console's Comments tab).
 */
export type CommentStatus = "open" | "resolved" | "dismissed" | "archived";
export const COMMENT_STATUSES: readonly CommentStatus[] = ["open", "resolved", "dismissed", "archived"];

/** Who a comment @-mentions: people (user ids) and agent sessions. */
export interface CommentMentions {
  people: string[];
  agents: string[];
}

/** Who can be @-mentioned in a project's comments: its members and their agent sessions in it. */
export interface CommentParticipants {
  people: { id: string; name: string }[];
  agents: { id: string; name: string; personName: string }[];
}

/** One comment as `GET /api/projects/:id/comments` returns it. Replies carry `parentId`. */
export interface ProjectComment {
  id: string;
  objectType: CommentObjectType;
  objectId: string;
  parentId: string | null;
  body: string;
  author: { id: string; displayName: string | null } | null;
  /** The agent session that wrote it for `author`; null or absent when the person did. */
  agent?: { name: string } | null;
  createdAt: string;
  editedAt: string | null;
  /** The thread's status; absent from older servers (then resolved when `resolvedAt` is set). */
  status?: CommentStatus;
  /** When and by whom the status last left open. */
  resolvedAt: string | null;
  resolvedBy: { id: string; displayName: string | null } | null;
  /** Who it @-mentions; absent from older servers. */
  mentions?: CommentMentions;
  /** It @-mentions the reader. */
  toReader?: boolean;
  /** Where a map pin, street or junction thread is; null or absent otherwise and on replies. */
  at?: CommentPoint | null;
  /** The name a street or junction thread is listed by. */
  label?: string | null;
  /** Opened from a .mslab file: who wrote and resolved it are the names the file kept. Absent from older APIs. */
  fromFile?: boolean;
  fileAuthor?: string | null;
  fileResolvedBy?: string | null;
}

/** Purpose: the comments API of one project. Every write sends the session's CSRF token. */
export function projectComments(projectId: string, csrf: string) {
  const base = `/api/projects/${encodeURIComponent(projectId)}/comments`;
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  return {
    /** The comments, and who can be @-mentioned in them (absent from older servers). */
    list: () => get<{ comments: ProjectComment[]; participants?: CommentParticipants }>(base),
    add: (body: {
      objectType: CommentObjectType;
      objectId: string;
      body: string;
      parentId?: string;
      mentions?: CommentMentions;
      /** A new map pin, street or junction thread: where it is (a pin's id is made by the server). */
      at?: CommentPoint;
      label?: string;
      /** The draft's key: sending it again with the same key gives back the comment already saved. */
      requestKey?: string;
    }) => send<{ comment: ProjectComment }>("POST", base, csrf, body).then((r) => r.comment),
    edit: (id: string, body: string, mentions?: CommentMentions) =>
      send<{ comment: ProjectComment }>("PATCH", one(id), csrf, {
        body,
        ...(mentions ? { mentions } : {}),
      }).then((r) => r.comment),
    resolve: (id: string, resolved: boolean) =>
      send<{ comment: ProjectComment }>("PUT", `${one(id)}/resolved`, csrf, { resolved }).then(
        (r) => r.comment,
      ),
    /** Set a thread's status: open, resolved, dismissed or archived. */
    setStatus: (id: string, status: CommentStatus) =>
      send<{ comment: ProjectComment }>("PUT", `${one(id)}/status`, csrf, { status }).then((r) => r.comment),
    remove: (id: string) => send<{ ok: true }>("DELETE", one(id), csrf),
  };
}
export type CommentsApi = ReturnType<typeof projectComments>;

/** Purpose: a thread's status, also from an older server that only knew resolved threads. */
export function statusOf(c: Pick<ProjectComment, "status" | "resolvedAt">): CommentStatus {
  return c.status ?? (c.resolvedAt ? "resolved" : "open");
}
