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

/**
 * Purpose: the `verify` option of a JSON body parser: refuses a body with a NUL in any string or key.
 * Throws: the 400 error the body parser sends.
 */
export function refuseNulInJson(_req: IncomingMessage, _res: ServerResponse, buf: Buffer): void {
  // Fast path: almost no body holds the six characters at all.
  if (buf.indexOf("\\u0000") === -1) return;
  if (jsonHasNul(buf.toString("utf8"))) throw refused();
}

/** Purpose: middleware that refuses a request whose address (path or query) holds a NUL (`%00`), with 400. */
export function refuseNulInUrl(req: Request, res: Response, next: NextFunction): void {
  if (!/%00/.test(req.originalUrl)) return next();
  res.status(400).json({ statusCode: 400, message: MESSAGE, error: "Bad Request" });
}
