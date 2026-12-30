import { ForbiddenException } from "@nestjs/common";
import { agentAccess } from "../agents/agent-call";
import { apiTokenCall } from "../iam/api-tokens";
import type { ProjectActor, ProjectsCore } from "./projects.service";
import { normalRailGuard, railGuardOn, type RailGuard, readRailGuard } from "./rail-guard";

/**
 * A project's guard rules for agents' railway saves (rail-guard.ts): reading them and setting them. Every member
 * reads them; only Owners set them, and never through an agent or an API token: the rules hold both, so
 * neither may lift them. ProjectsService makes it and calls it.
 */
export class ProjectRailGuardService {
  constructor(private readonly core: ProjectsCore) {}

  /** Purpose: the project's rules, for any member. */
  async get(actor: ProjectActor, id: string): Promise<RailGuard> {
    await this.core.load(actor, id, "read");
    return readRailGuard(this.core.db, id);
  }

  /**
   * Purpose: set the project's rules (Project preferences). Owners only, and not an agent or an API token.
   * Output: the rules as kept. Side effects: audit `project.agent_rail_guard_changed` when they change.
   */
  async set(actor: ProjectActor, id: string, rules: RailGuard): Promise<RailGuard> {
    // An agent's call carries its connection (agent-call.ts) whether or not the actor names it.
    if (actor.agent || agentAccess(id) !== null)
      throw new ForbiddenException("an agent may not change the guard rules that hold agents");
    if (apiTokenCall())
      throw new ForbiddenException({
        message: "an API token may not change the guard rules that hold agents and API tokens",
      });
    const next = normalRailGuard(rules);
    return this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "manage", tx, true);
      const before = await readRailGuard(tx, id);
      if (JSON.stringify(before) === JSON.stringify(next)) return before;
      await tx
        .updateTable("project.project")
        .set({ agent_rail_guard: railGuardOn(next) ? JSON.stringify(next) : null })
        .where("id", "=", id)
        .execute();
      await this.core.log(actor, id, "project.agent_rail_guard_changed", before, next, tx);
      return next;
    });
  }
}
