import { HttpStatus, RequestMethod } from "@nestjs/common";
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants";
import { z } from "zod";
import { BEARER_KEY, CROSS_ORIGIN_KEY, PUBLIC_KEY, REQUIRES_KEY } from "../iam/requires";
import { DOC_KEY, type RouteDoc, TAG_KEY } from "./doc";

/**
 * The OpenAPI 3.1 description of the REST API (03 §1), built from the routes themselves: each route's method,
 * path and permission come from its decorators, and its text and request schemas from `@ApiDoc`. The same
 * zod schemas that check requests describe them, so the reference cannot drift from the code.
 */

type Json = Record<string, unknown>;
/** A controller class: only its name, prototype and metadata are read. */
export type ControllerClass = { name: string; prototype: Record<string, unknown> };

/**
 * Purpose: every controller of a module and the modules it imports, each once.
 * Inputs: a module class or dynamic module. Output: the controller classes, in import order.
 */
export function controllersOf(root: unknown): ControllerClass[] {
  const seen = new Set<unknown>();
  const found = new Set<ControllerClass>();
  const walk = (m: unknown): void => {
    if (!m || seen.has(m)) return;
    seen.add(m);
    const dyn =
      typeof m === "object" && "module" in m
        ? (m as { module: object; controllers?: unknown[]; imports?: unknown[] })
        : null;
    const cls = (dyn ? dyn.module : m) as object;
    const list = [
      ...(dyn?.controllers ?? []),
      ...((Reflect.getMetadata("controllers", cls) as unknown[]) ?? []),
    ];
    for (const c of list) found.add(c as ControllerClass);
    for (const i of [...(dyn?.imports ?? []), ...((Reflect.getMetadata("imports", cls) as unknown[]) ?? [])])
      walk(i);
  };
  walk(root);
  return [...found];
}

/** One route as the builder sees it. */
export interface RouteInfo {
  controller: string;
  handler: string;
  method: string;
  paths: string[];
  action: string | null;
  isPublic: boolean;
  bearer: boolean;
  crossOrigin: boolean;
  status: number | undefined;
  doc: RouteDoc | undefined;
  tag: { name: string; description: string } | undefined;
  /** Whether the handler takes the whole body (`@Body()`) or the whole query (`@Query()`). */
  takesBody: boolean;
  takesQuery: boolean;
  /** Query values the handler takes one by one (`@Query("name")`). */
  queryNames: string[];
}

const BODY = 3;
const QUERY = 4;

/** Purpose: what a handler's parameter decorators take: the whole body or query, or named query values. */
function routeArgs(
  c: ControllerClass,
  name: string,
): Pick<RouteInfo, "takesBody" | "takesQuery" | "queryNames"> {
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, c, name) ?? {}) as Record<
    string,
    { data?: unknown }
  >;
  let takesBody = false;
  let takesQuery = false;
  const queryNames: string[] = [];
  for (const [key, v] of Object.entries(args)) {
    const type = Number(key.split(":")[0]);
    if (type === BODY && v.data === undefined) takesBody = true;
    if (type === QUERY && v.data === undefined) takesQuery = true;
    if (type === QUERY && typeof v.data === "string") queryNames.push(v.data);
  }
  return { takesBody, takesQuery, queryNames };
}

const meta = <T>(key: string, ...targets: object[]): T | undefined => {
  for (const t of targets) {
    const v = Reflect.getMetadata(key, t) as T | undefined;
    if (v !== undefined) return v;
  }
  return undefined;
};

/** Purpose: join a controller path and a route path into an OpenAPI path (`:id` → `{id}`, `*path` → `{path}`). */
export function openApiPath(base: string, sub: string): string {
  const joined = `/${base}/${sub}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1");
  return joined.replace(/[:*]([A-Za-z0-9_]+)/g, "{$1}");
}

/**
 * Purpose: list every route of the given controllers.
 * Inputs: controller classes. Output: one entry per handler, in declaration order.
 */
export function listRoutes(controllers: readonly ControllerClass[]): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const c of controllers) {
    const bases = [meta<string | string[]>(PATH_METADATA, c) ?? ""].flat();
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const fn = c.prototype[name];
      if (typeof fn !== "function") continue;
      const m = meta<RequestMethod>(METHOD_METADATA, fn);
      if (m === undefined) continue;
      const subs = [meta<string | string[]>(PATH_METADATA, fn) ?? ""].flat();
      out.push({
        controller: c.name,
        handler: name,
        method: RequestMethod[m],
        paths: bases.flatMap((b) => subs.map((s) => openApiPath(b, s))),
        action: meta<string>(REQUIRES_KEY, fn, c) ?? null,
        isPublic: meta<boolean>(PUBLIC_KEY, fn, c) === true,
        bearer: meta<boolean>(BEARER_KEY, fn, c) === true,
        crossOrigin: meta<boolean>(CROSS_ORIGIN_KEY, fn, c) === true,
        status: meta<number>(HTTP_CODE_METADATA, fn),
        doc: meta<RouteDoc>(DOC_KEY, fn),
        tag: meta<{ name: string; description: string }>(TAG_KEY, c),
        ...routeArgs(c, name),
      });
    }
  }
  return out;
}

/** Purpose: the JSON Schema of a zod schema, as the request side sees it. */
function schemaOf(s: z.ZodType): Json {
  const j = z.toJSONSchema(s, { io: "input", unrepresentable: "any" }) as Json;
  delete j.$schema;
  return j;
}

const MEDIA: Record<string, Json> = {
  json: { "application/json": { schema: {} } },
  binary: {
    "application/octet-stream": { schema: { type: "string", contentMediaType: "application/octet-stream" } },
  },
  image: { "image/*": { schema: { type: "string", contentMediaType: "image/*" } } },
  tile: {
    "application/x-protobuf": { schema: { type: "string", contentMediaType: "application/x-protobuf" } },
    "image/*": { schema: { type: "string", contentMediaType: "image/*" } },
  },
  text: { "text/plain": { schema: { type: "string" } } },
  xml: { "application/xml": { schema: { type: "string" } } },
  html: { "text/html": { schema: { type: "string" } } },
  stream: { "text/event-stream": { schema: { type: "string" } } },
  multipart: { "multipart/form-data": { schema: { type: "object" } } },
  form: { "application/x-www-form-urlencoded": { schema: { type: "object" } } },
};

const ACTION_TEXT: Record<string, string> = {
  "session.own": "any signed-in user, Restricted users included",
  "instance.read": "Owners, Admins, Users and Viewers",
  "setup.manage": "the Owner, during setup",
  "users.manage": "Owners and Admins",
  "audit.read": "Owners and Admins",
  "projects.read": "Owners, Admins, Users and Viewers; the project role decides the rest",
  "projects.create": "Owners, Admins and Users",
  "agents.connect": "Owners, Admins and Users",
  "agents.manage": "Owners and Admins",
  "plugins.manage": "Owners and Admins",
  "tokens.manage": "Owners and Admins, signed in (never with an API token)",
};

/** Purpose: the operation object of one route on one path. */
function operation(r: RouteInfo, path: string, method: string): Json {
  const base = `${r.controller.replace(/Controller$/, "")}_${r.handler}`;
  const which = r.paths.length > 1 ? `_${r.paths.indexOf(path) + 1}` : "";
  const doc = r.doc;
  const unsafe = !["get", "head", "options"].includes(method);
  const op: Json = {
    operationId: base + which + (r.method === "ALL" ? `_${method}` : ""),
    tags: r.tag ? [r.tag.name] : [],
    summary: doc?.summary ?? "",
  };
  const who = r.isPublic
    ? r.bearer
      ? "Needs an agent access token (Bearer)."
      : "Open to anyone."
    : `Who may call it: ${ACTION_TEXT[r.action ?? ""] ?? r.action}.`;
  op.description = [doc?.description, who].filter(Boolean).join("\n\n");
  if (r.action) op["x-mobsimlab-action"] = r.action;

  const params: Json[] = [];
  for (const m of path.matchAll(/\{([^}]+)\}/g)) {
    const name = m[1] ?? "";
    params.push({
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
      ...(doc?.params?.[name] ? { description: doc.params[name] } : {}),
    });
  }
  if (doc?.query) {
    const q = schemaOf(doc.query);
    const props = q.properties as Record<string, Json> | undefined;
    if (q.type === "object" && props) {
      const required = (q.required as string[] | undefined) ?? [];
      for (const [name, schema] of Object.entries(props)) {
        const { description, ...rest } = schema;
        params.push({
          name,
          in: "query",
          required: required.includes(name),
          schema: rest,
          ...(description ? { description } : {}),
        });
      }
    } else {
      params.push({ name: "query", in: "query", style: "form", explode: true, schema: q });
    }
  }
  for (const name of r.queryNames) {
    if (params.some((p) => p.in === "query" && p.name === name)) continue;
    params.push({ name, in: "query", required: false, schema: { type: "string" } });
  }
  if (params.length) op.parameters = params;

  if (doc?.body) {
    op.requestBody = { required: true, content: { "application/json": { schema: schemaOf(doc.body) } } };
  } else if (doc?.request && doc.request !== "json") {
    op.requestBody = { required: true, content: MEDIA[doc.request] };
  }

  const kind = doc?.response ?? (r.status === HttpStatus.NO_CONTENT ? "empty" : "json");
  const code = String(r.status ?? (kind === "redirect" ? 302 : method === "post" ? 201 : 200));
  const ok: Json = { description: doc?.returns ?? (kind === "empty" ? "Done." : "OK.") };
  if (kind !== "empty" && kind !== "redirect") ok.content = MEDIA[kind];
  const responses: Json = { [code]: ok };
  if (doc?.body || doc?.query || doc?.request)
    responses["400"] = { $ref: "#/components/responses/BadRequest" };
  if (!r.isPublic || r.bearer) responses["401"] = { $ref: "#/components/responses/Unauthorized" };
  if (!r.isPublic) responses["403"] = { $ref: "#/components/responses/Forbidden" };
  if (params.some((p) => p.in === "path")) responses["404"] = { $ref: "#/components/responses/NotFound" };
  if (unsafe && !r.isPublic) responses["429"] = { $ref: "#/components/responses/TooManyRequests" };
  op.responses = responses;

  if (r.bearer) op.security = [{ agentToken: [] }];
  else if (r.isPublic) op.security = [];
  else op.security = unsafe ? [{ session: [], csrf: [] }] : [{ session: [] }];
  return op;
}

const error = (description: string): Json => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});

/**
 * Purpose: the OpenAPI 3.1 document of the REST API.
 * Inputs: the controllers and the instance's version. Output: the document, with paths sorted.
 * Routes without `@ApiDoc` still appear, with an empty summary (a test refuses them).
 */
export function buildOpenApi(controllers: readonly ControllerClass[], version: string): Json {
  const routes = listRoutes(controllers);
  const paths: Record<string, Json> = {};
  const tags = new Map<string, string>();
  for (const r of routes) {
    if (r.tag) tags.set(r.tag.name, r.tag.description);
    const methods = r.method === "ALL" ? ["get", "post", "delete"] : [r.method.toLowerCase()];
    for (const path of r.paths) {
      for (const method of methods) {
        paths[path] ??= {};
        paths[path][method] = operation(r, path, method);
      }
    }
  }
  const sorted = Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b)));
  return {
    openapi: "3.1.0",
    info: {
      title: "MobSimLab API",
      version,
      description:
        "The REST API of a MobSimLab instance. Paths are relative to the instance's address. See docs/api/README.md " +
        "for how to sign in, the CSRF header and the rate limits.",
      license: { name: "AGPL-3.0-or-later", identifier: "AGPL-3.0-or-later" },
    },
    tags: [...tags.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, description]) => ({ name, description })),
    paths: sorted,
    components: {
      securitySchemes: {
        session: {
          type: "apiKey",
          in: "cookie",
          name: "__Host-msl_session",
          description:
            "The sign-in session cookie the web app uses (named msl_session on plain-HTTP installs). Sessions end after 12 hours idle or 7 days.",
        },
        csrf: {
          type: "apiKey",
          in: "header",
          name: "X-CSRF-Token",
          description:
            "Needed with the session cookie on every request that changes something. GET /api/auth/me returns it as csrfToken. The Origin header must also be the instance's own address.",
        },
        agentToken: {
          type: "http",
          scheme: "bearer",
          description:
            "An agent access token (msl_at_…) or personal access token (msl_pat_…). Accepted only by /mcp.",
        },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            statusCode: { type: "integer" },
            message: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
            error: { type: "string" },
          },
          required: ["statusCode", "message"],
        },
      },
      responses: {
        BadRequest: error("The request did not fit; message lists the reasons."),
        Unauthorized: error("Not signed in, or the session or token has ended."),
        Forbidden: error("Signed in, but the role, project role, Origin or CSRF token does not allow this."),
        NotFound: error("Nothing with this ID, or nothing you may see."),
        TooManyRequests: error("Too many changes in a minute. Wait for the Retry-After header's seconds."),
      },
    },
  };
}
