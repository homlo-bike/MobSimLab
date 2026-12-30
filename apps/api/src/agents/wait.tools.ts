import { ForbiddenException } from "@nestjs/common";
import { z } from "zod";
import { savedByName } from "../projects/drawing-rows";
import type { ProjectActor, ProjectsService } from "../projects/projects.service";
import type { RunToolHost } from "./run.tools";
import { agentCall } from "./agent-call";
import type { AgentChatService, ChatMessage } from "./chat.service";
import { pause, WAIT_DEFAULT_S, WAIT_MAX_S } from "./extras.tools";

/**
 * Waiting for a project to change, so an agent sleeps until there is something new to work on instead of asking
 * again and again (wait_for_railway_change): a new version of the railway, or a new message in the Agents chat.
 */

const projectId = z.uuid().describe("project id from list_projects");

/** What the waiting tool needs. */
export interface WaitToolDeps {
  projects: ProjectsService;
  /** The Agents chat; absent: the tool waits for the railway only. */
  chat?: AgentChatService;
}

/** How often a waiting call looks at the railway and the chat, ms (tests shorten it). */
export const railwayPoll = { everyMs: 3000 };

/** Which chat messages end the wait. */
type ChatWake = "for_me" | "any" | "off";

/** Purpose: register wait_for_railway_change. */
export function registerWaitTools(h: RunToolHost, d: WaitToolDeps): void {
  const actor: ProjectActor = { userId: h.userId, role: h.role, ipHash: null, requestId: h.requestId };
  const reader = { agentConnectionId: h.connectionId };
  const chat = d.chat;
  /** A message this session wrote itself never wakes it. */
  const own = (m: ChatMessage) => m.author === "agent" && m.canEdit;
  /** For this session: from its person, or @-mentioning it (as read_chat_messages' wait_s). */
  const forMe = (m: ChatMessage) => !own(m) && ((m.author === "person" && m.mine) || m.toReader);

  h.server.registerTool(
    "wait_for_railway_change",
    {
      title: "Wait for the railway or the chat to change",
      description:
        "Waits until the project's railway is saved as a version other than since_version, or a new message " +
        "arrives in the Agents chat, and then answers with what changed, so an agent with nothing to do sleeps " +
        "instead of reading the project again and again. since_version is the railway version you last worked " +
        "on (railway_version or version from the rail tools, get_project or read_project_data; null when none " +
        "was saved). An agent that proposes its changes may give its proposal's version or the project's own " +
        "(live_version): a change to either ends the wait, and the answer gives your_proposal. With chat for_me (default) a " +
        "message from your person or one that @-mentions you ends the wait, with any every message but your " +
        "own, with off none. chat_after_id is the last chat message you know of: give the chat_last_id of the " +
        "previous answer so nothing is missed between calls; without it only messages after the call starts " +
        "count. The answer gives the railway's version now and who saved it, and how many new chat messages " +
        "there are; read them with read_chat_messages (after_id). It answers after timeout_s seconds at the " +
        `latest (default ${WAIT_DEFAULT_S}, at most ${WAIT_MAX_S}) with changed: false; then call it again. Many ` +
        "apps end a tool call after about a minute, so keep timeout_s under 60 unless yours waits longer.",
      inputSchema: {
        project_id: projectId,
        since_version: z
          .number()
          .int()
          .min(1)
          .nullable()
          .describe("the railway version you last worked on; null when the railway was never saved"),
        chat: z
          .enum(["for_me", "any", "off"])
          .default("for_me")
          .describe("which new Agents chat messages end the wait"),
        chat_after_id: z
          .string()
          .regex(/^\d{1,18}$/)
          .optional()
          .describe("the last chat message you know of (chat_last_id of the previous answer)"),
        timeout_s: z.number().int().min(1).max(WAIT_MAX_S).default(WAIT_DEFAULT_S),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    h.run(
      "project:read",
      async (a: {
        project_id: string;
        since_version: number | null;
        chat: ChatWake;
        chat_after_id?: string;
        timeout_s: number;
      }) => {
        const signal = agentCall()?.signal;
        const started = Date.now();
        const deadline = started + a.timeout_s * 1000;
        const head = () => d.projects.drawingHead(actor, a.project_id, "railway");
        let watchChat = chat && a.chat !== "off" ? chat : null;
        let chatClosed: string | null = null;
        /** Only members have the Agents chat: anyone else waits for the railway alone. */
        const closeChat = (e: unknown) => {
          if (!(e instanceof ForbiddenException)) throw e;
          watchChat = null;
          chatClosed = e.message;
        };
        // Where the chat stands: the id given, else the newest message when the call starts.
        let after: string | null = a.chat_after_id ?? null;
        if (watchChat && after === null)
          try {
            after = (await watchChat.page(actor, a.project_id, {}, reader)).messages.at(-1)?.id ?? "0";
          } catch (e) {
            closeChat(e);
          }
        // Counts only, so a long wait on a busy chat keeps no message text.
        let newMessages = 0;
        let forYou = 0;
        let woken = false;
        const wakes = (m: ChatMessage) => (a.chat === "any" ? !own(m) : forMe(m));
        /** One page (at most 200 messages) after `after` per look: a far-back chat_after_id reads on next time. */
        const readChat = async () => {
          if (!watchChat || after === null) return;
          try {
            const page = await watchChat.page(actor, a.project_id, { after }, reader);
            for (const m of page.messages) {
              if (!own(m)) newMessages++;
              if (forMe(m)) forYou++;
              if (wakes(m)) woken = true;
            }
            if (page.messages.length) after = page.messages.at(-1)!.id;
          } catch (e) {
            closeChat(e);
          }
        };
        const first = await head();
        let now = first;
        // The versions the agent may hold: the project's own and, for an agent that proposes, its proposal's.
        const known = [first.version, first.proposal?.version].filter((v) => v !== undefined);
        const railwayChanged = () =>
          !known.includes(a.since_version) ||
          now.version !== first.version ||
          now.proposal?.version !== first.proposal?.version;
        await readChat();
        while (!railwayChanged() && !woken && Date.now() < deadline && !signal?.aborted) {
          await pause(Math.min(railwayPoll.everyMs, Math.max(0, deadline - Date.now())), signal);
          now = await head();
          await readChat();
        }
        const changed = railwayChanged() || woken;
        return {
          changed,
          waited_s: Math.round((Date.now() - started) / 100) / 10,
          railway: {
            changed: railwayChanged(),
            version: now.version,
            since_version: a.since_version,
            ...(now.updatedAt ? { saved_at: now.updatedAt, saved_by: savedByName(now.updatedBy) } : {}),
            ...(now.proposal
              ? { your_proposal: { id: now.proposal.id, version: now.proposal.version } }
              : {}),
          },
          ...(chatClosed ? { chat: { watched: false, why: chatClosed } } : {}),
          ...(watchChat
            ? {
                chat: {
                  changed: woken,
                  new_messages: newMessages,
                  for_you: forYou,
                  chat_last_id: after,
                },
              }
            : {}),
          ...(changed
            ? {}
            : {
                note: "nothing changed yet; call wait_for_railway_change again (with chat_after_id = chat_last_id) to keep waiting",
              }),
        };
      },
    ),
  );
}
