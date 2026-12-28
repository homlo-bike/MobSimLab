import { Injectable } from "@nestjs/common";
import type { Server } from "socket.io";
import type { AgentLabel, Peer, Report, Saved, Where } from "./live.types";

/** The Socket.IO room of a project: everyone who has it open. */
export const projectRoom = (projectId: string) => `project:${projectId}`;

/** The Socket.IO room of a person: every window they have open, for their projects list. */
export const userRoom = (userId: string) => `user:${userId}`;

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
  /** The places the call's arguments name, outlined on the map, or null. */
  shape?: Where["shape"];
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

/**
 * Purpose: where an agent is shown after a call. A tool that belongs to no tab keeps the tab the agent was last
 * seen in (the GIS tab, the first time) and, when it names places, shows those.
 */
function placed(a: AgentAt, before: Where | null): Where | null {
  if (a.where) return a.where;
  if (!a.shape) return before;
  return { ...(before ?? { tab: "gis", view: null, object: null }), shape: a.shape };
}

/** What the database announces a change of (db/migrations/0049_live_changes.sql); also the ping's event name. */
export const LIVE_CHANGE_KINDS = ["runs", "imports", "population", "results", "area"] as const;
export type LiveChangeKind = (typeof LIVE_CHANGE_KINDS)[number];
/** Shortest time between two pings of one kind for one project, ms. */
export const CHANGE_EVERY_MS = 300;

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
   * Purpose: tell the windows of these people (or of everyone signed in, for a public project) that their projects
   * list changed, so the projects home loads it again. The message carries nothing: each window asks for the list
   * it may see.
   */
  projectsChanged(userIds: readonly string[] | "everyone"): void {
    if (!this.server) return;
    if (userIds === "everyone") this.server.emit("projects");
    else if (userIds.length) this.server.to(userIds.map(userRoom)).emit("projects");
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
      where: placed(a, before?.peer.where ?? null),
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

  /**
   * Purpose: everyone in a project now, for an agent (read_live_project): each window people have it open in, with
   * where they are and what their page shows of the checks and console lines, then the agents at
   * work there.
   */
  async people(projectId: string): Promise<{ peer: Peer; report: Report | null }[]> {
    const sockets = this.server ? await this.server.in(projectRoom(projectId)).fetchSockets() : [];
    const windows = sockets.flatMap((s) => {
      const d = s.data as Partial<{
        userId: string;
        name: string | null;
        picture: string | null;
        projectId: string | null;
        where: Where | null;
        report: Report | null;
      }>;
      if (!d.userId || d.projectId !== projectId) return [];
      return [
        {
          peer: {
            id: s.id,
            userId: d.userId,
            name: d.name ?? null,
            picture: d.picture ?? null,
            where: d.where ?? null,
          },
          report: d.report ?? null,
        },
      ];
    });
    return [...windows, ...this.agentPeers(projectId).map((peer) => ({ peer, report: null }))];
  }

  /**
   * Purpose: tell the windows that show a project's agents chat that it changed, so they read it at once
   * (ADR-0035, migration 0036). The ping carries no message: each window reads what its person may see. `userId`
   * limits it to one person's windows (their own chat or a private tab); null pings everyone in the project.
   */
  chat(projectId: string, userId: string | null): void {
    const server = this.server;
    if (!server) return;
    if (userId === null) {
      server.to(projectRoom(projectId)).emit("chat");
      return;
    }
    void server
      .in(projectRoom(projectId))
      .fetchSockets()
      .then((sockets) => {
        for (const s of sockets) if ((s.data as { userId?: string }).userId === userId) s.emit("chat");
      });
  }

  /**
   * Purpose: tell everyone with a project open that its comments changed (added, edited, given a status or
   * deleted), so their pages read them again at once. The ping carries no comment: each page reads what it may.
   */
  comments(projectId: string): void {
    this.server?.to(projectRoom(projectId)).emit("comments");
  }

  /** Pings waiting to be sent, by project and kind: a burst of changes (a run's progress) is one ping. */
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();
  /** Who in this process is told of each change (`watch`), and of announcements that may have been missed. */
  private readonly watchers: Array<(projectId: string, kind: LiveChangeKind) => void> = [];
  private readonly missers: Array<(since: Date) => void> = [];

  /**
   * Purpose: tell everyone with a project open that its simulation runs, imports, population layers or saved results
   * changed, so their pages read them at once instead of asking every few seconds (0049, 0058). The ping carries
   * nothing: each page reads what it may. Several changes within CHANGE_EVERY_MS are one ping, sent at the end of that time.
   */
  changed(projectId: string, kind: LiveChangeKind): void {
    for (const fn of this.watchers) fn(projectId, kind);
    const key = `${projectId}\u0000${kind}`;
    if (this.pending.has(key)) return;
    const timer = setTimeout(() => {
      this.pending.delete(key);
      this.server?.to(projectRoom(projectId)).emit(kind);
    }, CHANGE_EVERY_MS);
    timer.unref?.();
    this.pending.set(key, timer);
  }

  /**
   * Purpose: be told in this process of each change the database announces, as it comes (a map data import the
   * jobs process finished, ADR-0054, so the API drops what it kept of the project's data).
   */
  watch(fn: (projectId: string, kind: LiveChangeKind) => void): void {
    this.watchers.push(fn);
  }

  /**
   * Purpose: be told when the database's announcements may have been missed: the listening connection was lost
   * and is back. `since` is when it was lost; what changed after it should be read again.
   */
  watchMissed(fn: (since: Date) => void): void {
    this.missers.push(fn);
  }

  /** Purpose: say that announcements since `since` may have been missed (LiveChanges, listening again). */
  missed(since: Date): void {
    for (const fn of this.missers) fn(since);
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
