import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { z } from "zod";
import type { MslRequest } from "../auth/session.service";
import { apiTokenCall } from "../iam/api-tokens";
import { ProjectsService } from "../projects/projects.service";

const uuid = z.uuid();
const TTL_MS = 60_000;

/**
 * Checks that the caller may read a project before a shared endpoint (street tiles, terrain) answers from the
 * project's imported data. Positive answers are remembered for a minute per person, API token and project, because
 * a map asks for many tiles at once. The token is part of the key: a token limited to other projects must not be
 * let through on the strength of its person's browser having opened this one. A project the caller cannot read is
 * a 404, as everywhere else.
 */
@Injectable()
export class ProjectGate {
  private readonly ok = new Map<string, number>();

  constructor(private readonly projects: ProjectsService) {}

  /**
   * Purpose: the project ID from a `project` parameter after checking read access; undefined when absent.
   * Throws 400 for a malformed ID, 404 when the caller cannot read the project.
   */
  async readable(req: MslRequest, project: unknown): Promise<string | undefined> {
    if (project === undefined || project === null || project === "") return undefined;
    const r = uuid.safeParse(project);
    if (!r.success) throw new BadRequestException("project must be a project ID");
    const s = req.session;
    if (!s) throw new ForbiddenException();
    // The token the request runs with (iam/api-tokens.ts), or the session cookie's own key.
    const token = apiTokenCall()?.id ?? s.apiToken?.id ?? "session";
    const key = `${s.actor.userId}/${token}/${r.data}`;
    const until = this.ok.get(key);
    if (until && until > Date.now()) return r.data;
    await this.projects.access(
      { userId: s.actor.userId, role: s.actor.role, ipHash: null, requestId: req.requestId ?? null },
      r.data,
      "read",
    );
    if (this.ok.size > 10_000) this.ok.clear();
    this.ok.set(key, Date.now() + TTL_MS);
    return r.data;
  }
}
