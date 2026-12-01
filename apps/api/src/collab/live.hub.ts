import { Injectable } from "@nestjs/common";
import type { Server } from "socket.io";
import type { Saved } from "./live.types";

/** The Socket.IO room of a project: everyone who has it open. */
export const projectRoom = (projectId: string) => `project:${projectId}`;

/**
 * What the rest of the API tells the people who have a project open (10 §1.2 change feed): a drawing was saved, or
 * someone lost access. Kept apart from the gateway, which needs the projects service, so the projects service can
 * use it without a circle. Does nothing until the gateway has started.
 */
@Injectable()
export class LiveHub {
  server: Server | null = null;

  /** Purpose: tell everyone with the project open that a drawing was saved, so they load it. */
  saved(projectId: string, saved: Saved): void {
    this.server?.to(projectRoom(projectId)).emit("saved", saved);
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
