import { HttpException } from "@nestjs/common";
import { busyAnswer } from "../db/busy";
import { withMsg } from "../i18n/api-message.filter";

/**
 * Purpose: the error answer a request would have had, for a background job (`Prefer: respond-async`) that ended
 * with `e`. Inputs: the error, and the English message for an unexpected one. Output: the status, the English
 * message and the message key (`msg`) the app shows in its language.
 */
export function jobError(
  error: unknown,
  fallback: string,
): { statusCode: number; message: string; msg?: unknown } {
  const e = busyAnswer(error);
  if (!(e instanceof HttpException)) return { statusCode: 500, message: fallback };
  const r = withMsg(e).getResponse();
  const b = (typeof r === "string" ? { message: r } : r) as { message?: unknown; msg?: unknown };
  const m = Array.isArray(b.message) ? b.message.join("; ") : String(b.message ?? e.message);
  return { statusCode: e.getStatus(), message: m, ...(b.msg ? { msg: b.msg } : {}) };
}
