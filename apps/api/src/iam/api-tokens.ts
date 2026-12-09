import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import type { Database } from "../db/database";
import type { Action } from "./policy";

/**
 * API tokens for scripts (docs/api/README.md): what each permission allows, and the token a request runs with,
 * kept for the whole request so the project services hold it to its projects without every route passing it on.
 */

/** The permissions an Owner or Admin can tick on a token. None is on by default. */
export const API_PERMISSIONS = {
  "projects:read": "Read projects: their saved data, results, runs, comments and members",
  "projects:write":
    "Edit projects: lines, railway, depots, imports, runs and comments, as the token's maker may",
  "projects:manage":
    "Manage projects: create, copy, open project files, archive, delete, members and sharing",
  "agents:assign": "Manage AI agents: the instance's agent settings, and creating and assigning agents",
  "users:manage":
    "Manage users: approve, change roles, remove, sign-up rules, group mappings and the log level",
  "plugins:manage": "Manage plugins, basemap keys and map layers",
  "audit:read": "Read and verify the audit log",
} as const;
export type ApiPermission = keyof typeof API_PERMISSIONS;
export const API_PERMISSION_IDS = Object.keys(API_PERMISSIONS) as ApiPermission[];

const PROJECT_PERMISSIONS: readonly ApiPermission[] = ["projects:read", "projects:write", "projects:manage"];

/**
 * Which route actions a token may use, by permission. Actions not listed here are never open to a token: a
 * person's own session and preferences (`session.own`), setup, connecting agents or making agent tokens
 * (`agents.connect`), and managing API tokens.
 */
const ACTIONS_BY_PERMISSION: Record<ApiPermission, readonly Action[]> = {
  "projects:read": ["projects.read"],
  "projects:write": ["projects.read"],
  "projects:manage": ["projects.read", "projects.create"],
  "agents:assign": ["agents.manage"],
  "users:manage": ["users.manage"],
  "plugins:manage": ["plugins.manage"],
  "audit:read": ["audit.read"],
};

/** Purpose: whether a token with these permissions may call a route that needs `action`. */
export function tokenAllows(permissions: ReadonlySet<ApiPermission>, action: Action): boolean {
  // Map data, places, terrain and the API reference: any token may read what every member may read.
  if (action === "instance.read") return permissions.size > 0;
  for (const p of permissions) if (ACTIONS_BY_PERMISSION[p].includes(action)) return true;
  return false;
}

/** Only Owners and Admins make and use API tokens (product owner, 2026-12-09). */
export const API_TOKEN_ROLES = ["owner", "admin"] as const;

/** Token prefix, so leaked tokens are recognisable by secret scanners. */
export const API_TOKEN_PREFIX = "msl_api_";

/** Purpose: a new random API token. */
export function newApiToken(): string {
  return API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/** Purpose: the API token in an `Authorization: Bearer` header, or null when there is none. */
export function bearerApiToken(header: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return m?.[1]?.startsWith(API_TOKEN_PREFIX) ? m[1] : null;
}

/** The token a request runs with. */
export interface ApiTokenCall {
  id: string;
  name: string;
  createdBy: string;
  permissions: ReadonlySet<ApiPermission>;
  /** The projects it reaches, or null for all the projects its maker reaches. */
  projects: Set<string> | null;
}

const store = new AsyncLocalStorage<{ call?: ApiTokenCall }>();

/** Purpose: Express middleware giving every request a place for its API token (set by the access guard). */
export function apiTokenScope(_req: Request, _res: Response, next: NextFunction): void {
  store.run({}, next);
}

/** Purpose: record the token the current request runs with. */
export function setApiTokenCall(call: ApiTokenCall): void {
  const holder = store.getStore();
  if (!holder) throw new Error("API token scope missing");
  holder.call = call;
}

/** Purpose: the API token the current request runs with, or undefined for a person or an agent. */
export function apiTokenCall(): ApiTokenCall | undefined {
  return store.getStore()?.call;
}

/** Purpose: run `fn` as a request made with `call` (tests and background work started by a token). */
export function withApiTokenCall<T>(call: ApiTokenCall, fn: () => T): T {
  return store.run({ call }, fn);
}

/** Purpose: whether the current token, if any, reaches a project (it is hidden from the token otherwise). */
export function tokenSeesProject(projectId: string): boolean {
  const c = apiTokenCall();
  if (!c) return true;
  if (!PROJECT_PERMISSIONS.some((p) => c.permissions.has(p))) return false;
  return c.projects === null || c.projects.has(projectId);
}

/**
 * Purpose: hold the current token, if any, to its permissions in a project. Inputs: project id and the project
 * action (read, comment, edit, manage). Throws 404 for a project the token does not reach, so its existence does
 * not leak, and 403 when the token's permissions do not allow the action.
 */
export function checkTokenProject(projectId: string, action: "read" | "comment" | "edit" | "manage"): void {
  const c = apiTokenCall();
  if (!c) return;
  if (!tokenSeesProject(projectId)) throw new NotFoundException("project not found");
  if (action === "manage" && !c.permissions.has("projects:manage"))
    throw new ForbiddenException(
      "this API token may not manage projects (members, sharing, archiving or deleting)",
    );
  if (
    (action === "edit" || action === "comment") &&
    !c.permissions.has("projects:write") &&
    !c.permissions.has("projects:manage")
  )
    throw new ForbiddenException("this API token may only read projects");
}

/**
 * Purpose: the projects the current token may see, for queries over many projects (the comment bell). Null when
 * no token is calling or it reaches every project of its maker.
 */
export function tokenProjectFilter(): { only: string[] } | null {
  const c = apiTokenCall();
  if (!c) return null;
  if (!PROJECT_PERMISSIONS.some((p) => c.permissions.has(p))) return { only: [] };
  return c.projects === null ? null : { only: [...c.projects] };
}

/**
 * Purpose: let the current token reach a project it has just made (create, copy, open a project file) when it is
 * limited to chosen projects. Side effects: a row in `iam.api_token_project`, and the same in the request's call.
 */
export async function grantTokenProject(db: Database, projectId: string): Promise<void> {
  const c = apiTokenCall();
  if (!c || c.projects === null) return;
  await db
    .insertInto("iam.api_token_project")
    .values({ token_id: c.id, project_id: projectId })
    .onConflict((oc) => oc.doNothing())
    .execute();
  c.projects.add(projectId);
}

/**
 * Purpose: narrow a project filter of the calling agent (agents/agent-call.ts `agentProjectFilter`) to the projects
 * the calling API token reaches as well. Output: the filter to apply, or null for every project.
 */
export function narrowToToken(
  f: { only: string[] } | { except: string[] } | null,
): { only: string[] } | { except: string[] } | null {
  const t = tokenProjectFilter();
  if (!t) return f;
  if (!f) return t;
  if ("only" in f) return { only: f.only.filter((id) => t.only.includes(id)) };
  return { only: t.only.filter((id) => !f.except.includes(id)) };
}
