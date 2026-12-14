import { agentLabel } from "../agents/agent-label";
import type { Database } from "../db/database";

/** Who can be @-mentioned in a project: people (members) and agent sessions, by id and name. */
export interface Participants {
  people: { id: string; name: string }[];
  /** `teams`: the team names their person gave the session, for team mentions in the agents chat. */
  agents: { id: string; name: string; personName: string; teams?: string[] }[];
}

/**
 * Purpose: the members of a project and the live agent sessions that work in it (a session its person ticked the
 * project for, not revoked or expired), or only one person's (`only`). Used by the agents chat and the comments
 * for @-mentions. Inputs: the database, the project, a person or null. Output: people and sessions by name.
 * Reads only.
 */
export async function projectParticipants(
  db: Database,
  projectId: string,
  only: string | null = null,
): Promise<Participants> {
  let people = db
    .selectFrom("project.member as m")
    .innerJoin("iam.user as u", "u.id", "m.user_id")
    .select(["u.id", "u.display_name"])
    .where("m.project_id", "=", projectId);
  if (only) people = people.where("m.user_id", "=", only);
  let agents = db
    .selectFrom("agent.connection as c")
    .innerJoin("agent.session_project as s", "s.connection_id", "c.id")
    .innerJoin("project.member as m", (j) =>
      j.onRef("m.user_id", "=", "c.user_id").on("m.project_id", "=", projectId),
    )
    .innerJoin("iam.user as u", "u.id", "c.user_id")
    .select(["c.id", "c.name", "c.model", "c.teams", "u.display_name"])
    .where("s.project_id", "=", projectId)
    .where("c.revoked_at", "is", null)
    .where((eb) => eb.or([eb("c.expires_at", "is", null), eb("c.expires_at", ">", new Date())]));
  if (only) agents = agents.where("c.user_id", "=", only);
  return {
    people: (await people.orderBy("u.display_name").execute()).map((r) => ({
      id: r.id,
      name: r.display_name ?? "",
    })),
    agents: (await agents.orderBy("c.created_at").execute()).map((r) => ({
      id: r.id,
      name: agentLabel(r.name, r.model),
      personName: r.display_name ?? "",
      teams: r.teams,
    })),
  };
}
