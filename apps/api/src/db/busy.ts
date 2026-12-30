import { HttpException, HttpStatus } from "@nestjs/common";

/** The answer when the database gave up a request at one of its timeouts (API_MESSAGES `api.http.busy`). */
export const DATABASE_BUSY = "the server is busy right now; try again in a moment";
/** When to ask again after {@link DATABASE_BUSY}, s. */
export const BUSY_RETRY_S = 10;

/** PostgreSQL's errors at DB_TIMEOUTS (database.ts): lock_timeout, statement_timeout, idle_in_transaction. */
const TIMEOUT_CODES = new Set(["55P03", "57014", "25P03"]);
/**
 * What pg says of a query on a connection the server closed before it, as it does at the idle-in-transaction
 * timeout: that error itself goes to the connection, not to a query. The query was never sent.
 */
const CLOSED_BEFORE = /connection error and is not queryable/;

/** Purpose: whether a query failed because the database gave it up at a timeout (DB_TIMEOUTS); nothing was saved. */
export function isDatabaseBusy(e: unknown): e is Error {
  if (!(e instanceof Error)) return false;
  const code = (e as { code?: unknown }).code;
  return (typeof code === "string" && TIMEOUT_CODES.has(code)) || CLOSED_BEFORE.test(e.message);
}

/** Purpose: the 503 "try again" answer for a query the database gave up at a timeout; any other error as it is. */
export function busyAnswer(e: unknown): unknown {
  return isDatabaseBusy(e)
    ? new HttpException(DATABASE_BUSY, HttpStatus.SERVICE_UNAVAILABLE, { cause: e })
    : e;
}
