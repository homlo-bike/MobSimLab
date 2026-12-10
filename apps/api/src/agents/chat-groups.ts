/**
 * Group and team mentions of the agents chat (ADR-0035, migration 0041): `all` mentions everyone in the tab,
 * `users` every person, `agents` every agent session, and `team:<name>` the agent sessions their person gave that
 * team name in Connected agents.
 */

/** The groups every tab has. */
export const CHAT_GROUPS = ["all", "users", "agents"] as const;
/** A team name: lower-case letters, digits and hyphens, 1 to 30, not one of the groups. */
export const TEAM_NAME = /^[a-z0-9][a-z0-9-]{0,29}$/;
/** Most team names one agent session has. */
export const MAX_TEAMS = 10;
/** Most groups and teams one message mentions. */
export const MAX_GROUP_MENTIONS = 20;
/** Refusal of a team name that does not follow TEAM_NAME or is a group's name. */
export const BAD_TEAM =
  "a team name is 1 to 30 lower-case letters, digits or hyphens, and not all, users or agents";

/** Purpose: whether a name may be a team's. */
export function isTeamName(name: string): boolean {
  return TEAM_NAME.test(name) && !(CHAT_GROUPS as readonly string[]).includes(name);
}

/** Purpose: team names as stored: trimmed, lower case, each once, in the order given. Throws BAD_TEAM text. */
export function cleanTeams(names: readonly string[]): string[] {
  const out = [...new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean))];
  if (!out.every(isTeamName)) throw new Error(BAD_TEAM);
  return out;
}

/**
 * Purpose: whether a message's group mentions reach a reader. Inputs: the stored groups, whether the reader is an
 * agent session, and that session's teams. Output: true when a group or team names the reader.
 */
export function groupsReach(groups: readonly string[], agent: boolean, teams: readonly string[]): boolean {
  if (groups.includes("all")) return true;
  if (!agent) return groups.includes("users");
  return groups.includes("agents") || teams.some((t) => groups.includes(`team:${t}`));
}
