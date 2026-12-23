import { ConflictException } from "@nestjs/common";
import {
  draftParts,
  lastProposals,
  openProposalPart,
  otherOpenProposals,
  type OtherProposal,
  proposeDraft,
  type ProposalState,
} from "../agents/edits";
import { agentAccess, agentCall, noteProposed, stopIfCallerGone } from "../agents/agent-call";
import { drawing, drawingQuery } from "./drawing-rows";
import { DRAWING_KINDS, type DrawingKind } from "./drawings";
import type { ProjectActor, ProjectDrawing, ProjectsCore } from "./projects.service";

/**
 * Purpose: the 409 for a change of a part that started neither from the version the caller reads nor, for an agent
 * that proposes its changes, from the project's own version. Inputs: the part as the caller reads it (absent:
 * never saved). Output: the refusal, with that version (`current`) and the agent's proposal holding the part.
 */
export function savedSince(cur: ProjectDrawing | undefined): ConflictException {
  return new ConflictException({
    message: "someone else saved this drawing since you opened it",
    current: cur?.version ?? null,
    ...(cur?.proposal ? { proposal: cur.proposal } : {}),
  });
}

/**
 * An agent's proposals for a project (ADR-0035, agent extras): saving an agent's change into its open proposal, the
 * proposal's parts it reads in place of the saved ones, and its own and its person's other agents' proposals.
 * ProjectsService makes it and calls it; controllers and agent tools keep calling ProjectsService.
 */
export class ProjectProposalsService {
  constructor(private readonly core: ProjectsCore) {}

  /**
   * Purpose: save an agent's change of a part into its open proposal for the project, not the project
   * (ADR-0035, agent extras). Same checks as saveDrawing: role, and the version the agent started from, which is
   * the proposal's own version of the part once the proposal has changed it.
   * Output: the part as the agent now reads it, with the proposal's version. Side effects: audit
   * `project.drawing_proposed` (kind, versions, size and the agent); nobody else's view changes.
   */
  async proposeDrawing(
    actor: ProjectActor,
    id: string,
    kind: DrawingKind,
    doc: unknown,
    baseVersion: number | null,
  ): Promise<ProjectDrawing> {
    const agent = actor.agent!;
    const json = JSON.stringify(doc);
    const version = await this.core.db.transaction().execute(async (tx) => {
      await this.core.load(actor, id, "edit", tx);
      const cur = await drawingQuery(tx)
        .where("d.project_id", "=", id)
        .where("d.kind", "=", kind)
        .executeTakeFirst();
      const r = await proposeDraft(tx, {
        connectionId: agent.connectionId,
        userId: actor.userId,
        clientName: agent.client,
        projectId: id,
        kind,
        tool: agent.tool,
        doc,
        baseVersion,
        saved: cur ? { version: cur.version, doc: cur.doc } : null,
      });
      if (r === "conflict") {
        const part = (await draftParts(tx, agent.connectionId, id)).find((x) => x.kind === kind);
        throw savedSince(
          part
            ? {
                kind,
                schemaVersion: DRAWING_KINDS[kind].schemaVersion,
                doc: null,
                version: part.version,
                updatedAt: part.updatedAt.toISOString(),
                updatedBy: null,
                proposal: { id: part.proposalId, liveVersion: cur?.version ?? null },
              }
            : cur && (await this.core.asSeenBy(actor, drawing(cur))),
        );
      }
      await this.core.log(
        actor,
        id,
        "project.drawing_proposed",
        null,
        { kind, proposal: r.proposalId, version: r.version, bytes: Buffer.byteLength(json), agent },
        tx,
      );
      // Last before the commit: an agent that hung up during the save has it rolled back.
      stopIfCallerGone();
      return { ...r, liveVersion: cur?.version ?? null };
    });
    noteProposed({
      projectId: id,
      kind,
      proposalId: version.proposalId,
      version: version.version,
      liveVersion: version.liveVersion,
    });
    return {
      kind,
      schemaVersion: DRAWING_KINDS[kind].schemaVersion,
      doc,
      version: version.version,
      updatedAt: new Date().toISOString(),
      updatedBy: { id: actor.userId, displayName: null },
      proposal: { id: version.proposalId, liveVersion: version.liveVersion },
    };
  }

  /**
   * Purpose: the latest proposals of the agent calling for a project it may read, newest first, so it can tell
   * whether its person accepted or rejected them. None without an agent.
   */
  async agentProposals(actor: ProjectActor, id: string): Promise<ProposalState[]> {
    const call = agentCall();
    if (!call) return [];
    await this.core.load(actor, id, "read");
    return lastProposals(this.core.db, call.connectionId, id);
  }

  /**
   * Purpose: the open proposals for a project the agent calling may read, made by the other agents its person
   * connected, so it can check them before the person decides. None without an agent.
   */
  async otherAgentProposals(actor: ProjectActor, id: string): Promise<OtherProposal[]> {
    const call = agentCall();
    if (!call) return [];
    await this.core.load(actor, id, "read");
    return otherOpenProposals(this.core.db, call.userId, call.connectionId, id);
  }

  /**
   * Purpose: one part as an open proposal of the agent calling, or of another agent its person connected, has
   * it, for a project the agent may read. Output: null when there is no such open proposal or it does not
   * change the part.
   */
  async agentProposalPart(actor: ProjectActor, id: string, proposalId: string, kind: DrawingKind) {
    const call = agentCall();
    if (!call) return null;
    await this.core.load(actor, id, "read");
    return openProposalPart(this.core.db, call.userId, id, proposalId, kind);
  }

  /** Purpose: the open proposal's parts of the agent calling, when it proposes its changes to this project. */
  async drafts(id: string) {
    const call = agentCall();
    if (!call || agentAccess(id) !== "propose") return [];
    return draftParts(this.core.db, call.connectionId, id);
  }

  draftRow(d: { version: number; doc: unknown; updatedAt: Date }, userId: string) {
    return {
      version: d.version,
      updated_at: d.updatedAt,
      updated_by: userId,
      updated_by_name: null,
      agent_client: null,
      agent_tool: null,
      bytes: Buffer.byteLength(JSON.stringify(d.doc)),
    };
  }
}
