import { BadRequestException } from "@nestjs/common";
import type { z } from "zod";
import { prettifyError } from "zod";

/**
 * Checking what a request sent, for every controller: the input goes through a zod schema, and a request that
 * does not fit is answered 400 with the reasons.
 */

/**
 * Purpose: parse input with a zod schema. Inputs: the schema and the value (nothing counts as `{}`).
 * Output: the parsed value. Throws 400 with the list of issue messages.
 */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value ?? {});
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
  return r.data;
}

/**
 * Purpose: parse input with a zod schema, for routes whose errors name the field at fault. Inputs: the schema
 * and the value (nothing counts as `{}` when `emptyAsObject`). Output: the parsed value. Throws 400 with the
 * issues as one text, each with its path.
 */
export function parseNamed<T>(schema: z.ZodType<T>, value: unknown, emptyAsObject = false): T {
  const r = schema.safeParse(emptyAsObject ? (value ?? {}) : value);
  if (!r.success) throw new BadRequestException(prettifyError(r.error));
  return r.data;
}
