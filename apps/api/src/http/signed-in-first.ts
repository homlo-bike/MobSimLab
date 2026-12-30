import type { NextFunction, Request, Response } from "express";

/** Bodies up to this size are read for anyone, as on every other route; the route's guard then decides. */
export const SMALL_BODY_BYTES = 100 * 1024;

/**
 * Purpose: middleware put before a route's large body parser, so a body of many megabytes is read only for a
 * caller who is signed in. The access guard runs after the body is parsed, and without this a caller who is not
 * signed in could make the API read and parse up to 32 MB a request (code review 2026-12-21, M4). A body of at
 * most SMALL_BODY_BYTES, or a request without a body, goes on unchecked; the guard still checks every request.
 * Inputs: `signedIn` answers whether the request comes from a signed-in person (a session from the instance's
 * own page, or an API token), and `headers` what the 401 carries. Output: 401 without reading the body when it does not.
 */
export function signedInFirst(
  signedIn: (req: Request) => Promise<boolean>,
  headers: () => Record<string, string> = () => ({}),
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const declared = Number(req.headers["content-length"] ?? 0);
    const chunked = req.headers["transfer-encoding"] !== undefined;
    if (!chunked && Number.isFinite(declared) && declared <= SMALL_BODY_BYTES) return next();
    void signedIn(req).then(
      (ok) => {
        if (ok) return next();
        // Nothing of the body is read: the connection is closed after the answer instead.
        res.setHeader("Connection", "close");
        for (const [k, v] of Object.entries(headers())) res.setHeader(k, v);
        res.status(401).json({ statusCode: 401, message: "Unauthorized" });
      },
      (e: unknown) => next(e),
    );
  };
}
