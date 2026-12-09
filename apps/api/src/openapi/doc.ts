import { SetMetadata } from "@nestjs/common";
import type { z } from "zod";

export const DOC_KEY = "mobsimlab:doc";
export const TAG_KEY = "mobsimlab:tag";

/** What a route takes in its body, when it is not JSON. */
export type RequestKind = "json" | "binary" | "multipart" | "form";

/** What a route answers, when it is not JSON. */
export type ResponseKind =
  "json" | "binary" | "image" | "text" | "xml" | "html" | "redirect" | "empty" | "stream" | "tile";

/** The reference text of one route, read by the OpenAPI builder (openapi/spec.ts). */
export interface RouteDoc {
  /** One line: what the route does. */
  summary: string;
  /** More detail: who may call it, limits, side effects. */
  description?: string;
  /** The zod schema the handler parses the JSON body with. */
  body?: z.ZodType;
  /** The zod schema the handler parses the query string with. */
  query?: z.ZodType;
  /** The body's kind when it is not JSON (an uploaded file, a form). */
  request?: RequestKind;
  /** The answer's kind when it is not JSON. Default json, or empty for 204 routes. */
  response?: ResponseKind;
  /** What the answer holds, in words. */
  returns?: string;
  /** Path parameters that need a word of explanation. */
  params?: Record<string, string>;
}

/**
 * Purpose: document a route for the API reference (`/api/openapi.json`, docs/api/). Every route needs one; a test
 * fails the build when a route has none, so the reference stays complete.
 */
export const ApiDoc = (doc: RouteDoc): MethodDecorator => SetMetadata(DOC_KEY, doc);

/** Purpose: the reference section a controller's routes are listed under, with a line about it. */
export const ApiTag = (name: string, description: string): ClassDecorator =>
  SetMetadata(TAG_KEY, { name, description });
