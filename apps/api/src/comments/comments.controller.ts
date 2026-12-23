import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import {
  COMMENT_OBJECT_TYPES,
  COMMENT_STATUSES,
  CommentsService,
  MAX_COMMENT_MENTIONS,
} from "./comments.service";
import { parse } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();
/** Plain text with line breaks; the web app shows it as text, never as HTML. */
const body = z.string().trim().min(1, "a comment needs some text").max(4000);
/** The people (user ids) and agent sessions a comment @-mentions. */
const mentions = z.strictObject({
  people: z.array(uuid).max(MAX_COMMENT_MENTIONS),
  agents: z.array(uuid).max(MAX_COMMENT_MENTIONS),
});
const addBody = z.strictObject({
  objectType: z.enum(COMMENT_OBJECT_TYPES),
  objectId: z.string().trim().min(1).max(100),
  body,
  parentId: uuid.optional(),
  mentions: mentions.optional(),
  /** Where a new map pin, street or junction thread is: WGS84 longitude and latitude. */
  at: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).optional(),
  /** The name a street or junction thread is listed by. */
  label: z.string().trim().max(200).optional(),
  /** A key the client makes for the draft: sending the draft again with it gives back the comment already saved. */
  requestKey: uuid.optional(),
});
const editBody = z.strictObject({ body, mentions: mentions.optional() });
const resolveBody = z.strictObject({ resolved: z.boolean() });
const statusBody = z.strictObject({ status: z.enum(COMMENT_STATUSES) });

/**
 * Comments on project objects (10 §1.2): list, add, edit, give a status (resolve, dismiss, archive) and delete. Project roles are checked in
 * CommentsService; instance roles by the global guard.
 */
@ApiTag("Comments", "Comments on a project's objects.")
@Controller("api/projects/:id/comments")
export class CommentsController {
  constructor(
    private readonly comments: CommentsService,
    private readonly sessions: SessionService,
  ) {}

  private actor(req: MslRequest): ProjectActor {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    return {
      userId: s.actor.userId,
      role: s.actor.role,
      ipHash: this.sessions.ipHash(req.ip),
      requestId: req.requestId ?? null,
    };
  }

  /**
   * Purpose: every comment of the project, oldest first, and who can be @-mentioned in them (`participants`: the
   * members and their agent sessions in the project).
   */
  @Get()
  @ApiDoc({ summary: "Every comment of the project, oldest first, and who can be @-mentioned" })
  @Requires("projects.read")
  async list(@Param("id") id: string, @Req() req: MslRequest) {
    const actor = this.actor(req);
    const project = parse(uuid, id);
    return {
      comments: await this.comments.list(actor, project),
      participants: await this.comments.participants(actor, project),
    };
  }

  /**
   * Purpose: start a thread on an object or reply to one.
   * Body: `{ objectType, objectId, body, parentId?, mentions?, at?, label?, requestKey? }`; `at` is needed for a
   * new map pin, street thread. The same `requestKey` again gives back the comment already saved under it.
   */
  @Post()
  @ApiDoc({
    summary: "Start a thread on an object or reply to one",
    body: addBody,
  })
  @Requires("projects.read")
  async add(@Param("id") id: string, @Body() b: unknown, @Req() req: MslRequest) {
    return { comment: await this.comments.add(this.actor(req), parse(uuid, id), parse(addBody, b)) };
  }

  /** Purpose: change the text of one's own comment, and who it @-mentions. Body: `{ body, mentions? }`. */
  @Patch(":commentId")
  @ApiDoc({
    summary: "Change the text of one's own comment",
    body: editBody,
  })
  @Requires("projects.read")
  async edit(
    @Param("id") id: string,
    @Param("commentId") commentId: string,
    @Body() b: unknown,
    @Req() req: MslRequest,
  ) {
    const { body: text, mentions: m } = parse(editBody, b);
    return {
      comment: await this.comments.edit(this.actor(req), parse(uuid, id), parse(uuid, commentId), text, m),
    };
  }

  /** Purpose: set a thread's status: open, resolved, dismissed or archived. Body: `{ status }`. */
  @Put(":commentId/status")
  @ApiDoc({
    summary: "Set a thread's status: open, resolved, dismissed or archived",
    body: statusBody,
  })
  @Requires("projects.read")
  async status(
    @Param("id") id: string,
    @Param("commentId") commentId: string,
    @Body() b: unknown,
    @Req() req: MslRequest,
  ) {
    const { status } = parse(statusBody, b);
    return {
      comment: await this.comments.setStatus(
        this.actor(req),
        parse(uuid, id),
        parse(uuid, commentId),
        status,
      ),
    };
  }

  /** Purpose: mark a thread resolved or open it again. Body: `{ resolved }`. */
  @Put(":commentId/resolved")
  @ApiDoc({
    summary: "Mark a thread resolved or open it again",
    body: resolveBody,
  })
  @Requires("projects.read")
  async resolve(
    @Param("id") id: string,
    @Param("commentId") commentId: string,
    @Body() b: unknown,
    @Req() req: MslRequest,
  ) {
    const { resolved } = parse(resolveBody, b);
    return {
      comment: await this.comments.resolve(
        this.actor(req),
        parse(uuid, id),
        parse(uuid, commentId),
        resolved,
      ),
    };
  }

  /** Purpose: delete a comment (and its replies, when it starts a thread). */
  @Delete(":commentId")
  @ApiDoc({ summary: "Delete a comment (and its replies, when it starts a thread)" })
  @Requires("projects.read")
  async remove(@Param("id") id: string, @Param("commentId") commentId: string, @Req() req: MslRequest) {
    await this.comments.remove(this.actor(req), parse(uuid, id), parse(uuid, commentId));
    return { ok: true };
  }
}

const readBody = z.union([
  z.strictObject({ ids: z.array(uuid).min(1).max(200) }),
  z.strictObject({ all: z.literal(true) }),
]);

/**
 * The notices of new comments and replies on the caller's projects, for the Comments tab of the message console:
 * list them (with how many @-mention the caller) and mark them read.
 */
@ApiTag("Comments", "Comments on a project's objects.")
@Controller("api/comments")
export class CommentNoticesController {
  constructor(private readonly comments: CommentsService) {}

  private userId(req: MslRequest): string {
    const s = req.session;
    if (!s) throw new ForbiddenException();
    return s.actor.userId;
  }

  /** Purpose: the caller's new comments, newest first, how many there are and how many @-mention the caller. */
  @Get("new")
  @ApiDoc({ summary: "The caller's new comments, newest first, and how many there are" })
  @Requires("projects.read")
  async list(@Req() req: MslRequest) {
    return await this.comments.notices(this.userId(req));
  }

  /** Purpose: mark comments as read. Body: `{ ids }` or `{ all: true }`. */
  @Post("read")
  @ApiDoc({
    summary: "Mark comments as read",
    description: "Body: `{ ids }` or `{ all: true }`.",
    body: readBody,
  })
  @Requires("projects.read")
  async read(@Body() b: unknown, @Req() req: MslRequest) {
    await this.comments.markRead(this.userId(req), parse(readBody, b));
    return { ok: true };
  }
}
