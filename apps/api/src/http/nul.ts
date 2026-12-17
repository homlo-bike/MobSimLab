import type { IncomingMessage, ServerResponse } from "node:http";
import type { NextFunction, Request, Response } from "express";

/**
 * Text with a NUL character (U+0000) in it. PostgreSQL cannot store one in `text` or `jsonb`, so a request that
 * carried one reached the database and was answered 500 (a project name, a comment, a drawing). Such text is never
 * typed by a person, so it is refused at the door with 400, before any route sees it.
 */
const MESSAGE = "The request holds a NUL character (\\u0000), which text in MobSimLab cannot contain";

/** Purpose: an error the body parser answers with 400 (body-parser keeps an error's own status). */
function refused(): Error & { status: number; expose: boolean } {
  return Object.assign(new Error(MESSAGE), { status: 400, expose: true });
}

/**
 * Purpose: whether JSON text holds an escaped NUL (`\u0000`) in a string. A raw NUL byte is not valid JSON and
 * the parser refuses it itself; `\\u0000` (an escaped backslash, then the letters) is the text "\u0000" and is fine.
 */
export function jsonHasNul(text: string): boolean {
  return /(?:^|[^\\])(?:\\\\)*\\u0000/.test(text);
}

/** Requests whose JSON body `refuseNulInJson` has already checked, so `refuseNulInBody` need not walk it again. */
const checked = new WeakSet<object>();

/**
 * Purpose: the `verify` option of a JSON body parser: refuses a UTF-8 body with a NUL in any string or key.
 * A body in another character set (UTF-16, UTF-32) is left to `refuseNulInBody`, which reads it once parsed.
 * Throws: the 400 error the body parser sends.
 */
export function refuseNulInJson(req: IncomingMessage, _res: ServerResponse, buf: Buffer): void {
  const charset = /;\s*charset\s*=\s*"?([^";\s]+)/i
    .exec(req.headers["content-type"] ?? "")?.[1]
    ?.toLowerCase();
  if (charset && charset !== "utf-8" && charset !== "utf8") return;
  // Fast path: almost no body holds the six characters at all.
  if (buf.indexOf("\\u0000") !== -1 && jsonHasNul(buf.toString("utf8"))) throw refused();
  checked.add(req);
}

/** Purpose: whether a parsed body holds a NUL in any string or key (depth-first, without recursion). */
export function valueHasNul(value: unknown): boolean {
  const todo: unknown[] = [value];
  while (todo.length) {
    const v = todo.pop();
    if (typeof v === "string") {
      if (v.includes("\u0000")) return true;
    } else if (Array.isArray(v)) {
      for (const x of v) todo.push(x);
    } else if (v && typeof v === "object" && !Buffer.isBuffer(v))
      for (const [k, x] of Object.entries(v)) {
        if (k.includes("\u0000")) return true;
        todo.push(x);
      }
  }
  return false;
}

/**
 * Purpose: middleware after the body parsers that refuses, with 400, a parsed JSON or form body with a NUL that
 * `refuseNulInJson` could not see in the raw bytes (a form, or JSON in UTF-16). Raw uploads (Buffers) are files
 * and are left alone.
 */
export function refuseNulInBody(req: Request, res: Response, next: NextFunction): void {
  const body: unknown = req.body;
  if (checked.has(req) || body === undefined || Buffer.isBuffer(body) || !valueHasNul(body)) return next();
  res.status(400).json({ statusCode: 400, message: MESSAGE, error: "Bad Request" });
}

/** Purpose: middleware that refuses a request whose address (path or query) holds a NUL (`%00`), with 400. */
export function refuseNulInUrl(req: Request, res: Response, next: NextFunction): void {
  if (!/%00/.test(req.originalUrl)) return next();
  res.status(400).json({ statusCode: 400, message: MESSAGE, error: "Bad Request" });
}
