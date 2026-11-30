import type { NextFunction, Request, Response } from "express";
import type { AppLogger } from "./logger";

/** What the request log reads from a request: the guard has filled these in by the time the answer is sent. */
type Logged = Request & { requestId?: string; session?: { actor?: { userId?: string } } };

/**
 * Purpose: Express middleware that writes one DEBUG line per answered request: method, path, status and how
 * long it took, so a slow endpoint can be found in the server log (#340).
 * Inputs: the application logger. Output: the middleware; register it before the body parsers, so the time
 * includes reading the request.
 * Side effects: one log entry per request while the level is DEBUG or TRACE; nothing at INFO and above. The
 * path is logged without its query string, which can carry search text or keys.
 */
export function requestLog(logger: AppLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = process.hrtime.bigint();
    res.once("finish", () => {
      if (!logger.isLevelEnabled("debug")) return;
      const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10;
      const path = (req.originalUrl ?? req.url ?? "").split("?")[0];
      const r = req as Logged;
      logger.debug(`${req.method} ${path} ${res.statusCode} ${durationMs} ms`, {
        module: "http",
        // The request's log context has ended by now, so the IDs are passed on by hand.
        requestId: r.requestId,
        userId: r.session?.actor?.userId,
        method: req.method,
        path,
        status: res.statusCode,
        durationMs,
      });
    });
    next();
  };
}
