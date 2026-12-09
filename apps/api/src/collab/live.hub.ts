import { Injectable } from "@nestjs/common";
import type { Server } from "socket.io";
import type { AgentLabel, Peer, Saved, Where } from "./live.types";

/** The Socket.IO room of a project: everyone who has it open. */
export const projectRoom = (projectId: string) => `project:${projectId}`;

/**
 * What the rest of the API tells the people who have a project open (10 §1.2 change feed): a drawing was saved, or
 * someone lost access. Kept apart from the gateway, which needs the projects service, so the projects service can
 * use it without a circle. Does nothing until the gateway has started.
 */
/** An agent stays shown in a project this long after its last call there, ms. */
export const AGENT_IDLE_MS = 3 * 60_000;

/** An agent connection at work in a project, as `agentActive` is told. */
export interface AgentAt {
  connectionId: string;
  client: string;
  /** The person it works for. */
  userId: string;
  name: string | null;
  tool: string;
  /** Where its tool works in the project's tabs, or null when the tool belongs to none. */
  where: Where | null;
}

/** The peer id of an agent connection (people's are Socket.IO ids, which never look like this). */
export const agentPeerId = (connectionId: string) => `agent:${connectionId}`;

/** Where a saved drawing kind is edited on the page. */
const KIND_WHERE: Record<string, [string, string | null]> = {
  railway: ["create", "rail"],
  "rail-timetable": ["create", "rail"],
  "street-lines": ["create", "street"],
  depots: ["create", "depots"],
  "plugin-lines": ["create", null],
  preferences: ["preferences", null],
  fleet: ["preferences", null],
  schematic: ["schematic", null],
  story: ["story", null],
  costs: ["tables", null],
  fares: ["tables", null],
  benefits: ["tables", null],
  appraisal: ["tables", null],
  scenarios: ["tables", null],
  regions: ["gis", "regions"],
  demand: ["gis", "zones"],
  "street-setups": ["gis", "streets"],
  "junction-setups": ["gis", "streets"],
  "signal-corridors": ["gis", "streets"],
  "other-projects": ["gis", null],
};

/** Purpose: where on the page a saved drawing kind is edited, or null. */
export function kindWhere(kind: string): Where | null {
  const w = KIND_WHERE[kind];
  return w ? { tab: w[0], view: w[1], object: null, shape: null } : null;
}

@Injectable()
export class LiveHub {
  server: Server | null = null;
  /** How long an agent stays shown after its last call, ms; tests set their own. */
  agentIdleMs = AGENT_IDLE_MS;
  /** Agents at work, by project and peer id. */
  private readonly agents = new Map<
    string,
    Map<string, { peer: Peer; timer: ReturnType<typeof setTimeout> }>
  >();

  /**
   * Purpose: tell everyone with the project open that a drawing was saved, so they load it; a save by an agent
   * also shows the agent where that drawing is edited.
   */
  saved(projectId: string, saved: Saved): void {
    this.server?.to(projectRoom(projectId)).emit("saved", saved);
  }

  /**
   * Purpose: show an agent at work in a project to everyone who has it open, like a person (ADR-0035): where its
   * tool works and which tool it called. It is shown until AGENT_IDLE_MS after its last call.
   */
  agentActive(projectId: string, a: AgentAt): void {
    let here = this.agents.get(projectId);
    if (!here) this.agents.set(projectId, (here = new Map()));
    const id = agentPeerId(a.connectionId);
    const before = here.get(id);
    if (before) clearTimeout(before.timer);
    const label: AgentLabel = { client: a.client, tool: a.tool };
    const peer: Peer = {
      id,
      userId: a.userId,
      name: a.name,
      picture: null,
      // A tool that belongs to no tab keeps the place the agent was last seen at.
      where: a.where ?? before?.peer.where ?? null,
      agent: label,
    };
    const timer = setTimeout(() => {
      here.delete(id);
      if (!here.size) this.agents.delete(projectId);
      this.server?.to(projectRoom(projectId)).emit("left", { id });
    }, this.agentIdleMs);
    timer.unref?.();
    here.set(id, { peer, timer });
    this.server?.to(projectRoom(projectId)).emit("peer", peer);
  }

  /** Purpose: the agents at work in a project now, for someone who joins it. */
  agentPeers(projectId: string): Peer[] {
    return [...(this.agents.get(projectId)?.values() ?? [])].map((x) => x.peer);
  }

  /** Purpose: whether a person has the project open right now (a visitor of a public project, say). */
  async isHere(projectId: string, userId: string): Promise<boolean> {
    const server = this.server;
    if (!server) return false;
    const sockets = await server.in(projectRoom(projectId)).fetchSockets();
    return sockets.some((s) => (s.data as { userId?: string }).userId === userId);
  }

  /** Purpose: close a person's connections to a project they no longer have access to. */
  kick(projectId: string, userId: string): void {
    const server = this.server;
    if (!server) return;
    void server
      .in(projectRoom(projectId))
      .fetchSockets()
      .then((sockets) => {
        for (const s of sockets) if ((s.data as { userId?: string }).userId === userId) s.disconnect(true);
      });
  }
}
