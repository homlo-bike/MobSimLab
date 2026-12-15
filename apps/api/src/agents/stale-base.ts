import { ConflictException } from "@nestjs/common";

/**
 * Purpose: what an agent is told when a change of a part was refused because it did not start from the part as
 * the agent reads it (the projects service's 409): the version to pass instead, and for an agent that proposes its
 * changes both versions it may start from, so it does not send the same call again.
 * Inputs: the part as named to the agent ("railway", its kind), the base_version the agent sent, and the refusal.
 * Output: the message, or null when the error is not such a refusal.
 */
export function staleBaseText(part: string, base: number | null, e: unknown): string | null {
  if (!(e instanceof ConflictException)) return null;
  const r = e.getResponse();
  const o = typeof r === "object" && r ? (r as Record<string, unknown>) : {};
  // `current` is the version, or the whole part as saved (the web app's refusal), or absent.
  const c = o.current;
  const current =
    typeof c === "number"
      ? c
      : c && typeof c === "object" && typeof (c as { version?: unknown }).version === "number"
        ? (c as { version: number }).version
        : null;
  const p = o.proposal as { id?: unknown; liveVersion?: unknown } | undefined;
  const sent = base === null ? "null" : String(base);
  if (!("current" in o))
    return (
      `someone saved the ${part} since base_version ${sent}, so nothing was saved; read it again (get_project or ` +
      `read_project_data gives its version) and redo the change with that version`
    );
  if (p && typeof p.id === "string" && current !== null) {
    const live = typeof p.liveVersion === "number" ? p.liveVersion : null;
    return (
      `nothing was saved: base_version ${sent} is neither your open proposal ${p.id}'s version of the ${part} ` +
      `(${current}) nor the project's own (${live === null ? "never saved: null" : live}). Pass base_version ` +
      `${current} to change your proposal's ${part} further, or ${live === null ? "null" : live} to start ` +
      `your proposal's ${part} again from the project's own (your proposal's earlier changes to it are dropped). ` +
      `Do not send base_version ${sent} again.`
    );
  }
  if (current === null)
    return `nothing was saved: the project has never saved the ${part}, so base_version must be null; send the change again with base_version null`;
  return (
    `someone saved the ${part} since base_version ${sent}, so nothing was saved: it is now at version ${current}. ` +
    `Read it again with read_project_data and redo the change with base_version ${current}.`
  );
}
