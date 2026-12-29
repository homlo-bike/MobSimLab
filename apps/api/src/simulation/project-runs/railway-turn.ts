import { HttpException, HttpStatus } from "@nestjs/common";

/**
 * One railway write at a time per project. A railway change or a timetable publication loads the whole railway and
 * builds it, which for the Syria network takes 40 to 90 s and over a GB of memory. Two at once of one project start
 * from the same version, so the second always lost to the first at the save ("someone saved the railway since")
 * after its whole build: an agent that sent accept_rail_findings two at a time wasted half its work and swung the
 * API between 1 and 3.8 GB (Webtop, 29 Dec). A second write of the project is now refused before it loads anything.
 * The turn is per project, also for agents that propose their changes to drafts of their own: it caps how many
 * copies of one project's railway are built at once, not only who saves first.
 */

/** The projects whose railway is being changed or published now: what and since when (ms). */
const busy = new Map<string, { what: string; since: number }>();

/** Refused: another railway write of the project is running (HTTP 429, so the agent sees the message as it is). */
export class RailwayBusyError extends HttpException {
  constructor(what: string, seconds: number) {
    super(
      `nothing was done: ${what} of this project's railway started ${seconds} s ago and is still running, and ` +
        "railway changes and timetable publications of one project run one at a time (each builds the whole " +
        "railway: on a large one 40 to 90 s, at most 5 min). Send this call again in about a minute; if it was " +
        "yours, wait for its answer and send this one with the version it gives, else read the railway again " +
        "first. To make many changes at once, send them in one call (apply_rail_changes, accept_rail_findings) " +
        "rather than several calls side by side.",
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Purpose: run one railway write of a project, or refuse it at once when another of the project runs.
 * Inputs: the project, what the write is (for the refusal: "a railway change", "a timetable publication"), and the
 * write. Output: what the write gives. Throws {@link RailwayBusyError} when another write of the project runs;
 * otherwise what the write throws. Side effects: marks the project busy until the write ends.
 */
export async function oneRailwayWrite<T>(projectId: string, what: string, fn: () => Promise<T>): Promise<T> {
  const other = busy.get(projectId);
  if (other) throw new RailwayBusyError(other.what, Math.round((Date.now() - other.since) / 1000));
  const mine = { what, since: Date.now() };
  busy.set(projectId, mine);
  try {
    return await fn();
  } finally {
    if (busy.get(projectId) === mine) busy.delete(projectId);
  }
}
