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
import { COMMENT_OBJECT_TYPES, CommentsService } from "./comments.service";
import { parse } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";

const uuid = z.uuid();
/** Plain text with line breaks; the web app shows it as text, never as HTML. */
const body = z.string().trim().min(1, "a comment needs some text").max(4000);
const addBody = z.strictObject({
  objectType: z.enum(COMMENT_OBJECT_TYPES),
  objectId: z.string().trim().min(1).max(100),
  body,
  parentId: uuid.optional(),
});
const editBody = z.strictObject({ body });
const resolveBody = z.strictObject({ resolved: z.boolean() });

/**
 * Comments on project objects (10 §1.2): list, add, edit, resolve and delete. Project roles are checked in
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

  /** Purpose: every comment of the project, oldest first. */
  @Get()
  @ApiDoc({ summary: "Every comment of the project, oldest first" })
  @Requires("projects.read")
  async list(@Param("id") id: string, @Req() req: MslRequest) {
    return { comments: await this.comments.list(this.actor(req), parse(uuid, id)) };
  }

  /** Purpose: start a thread on an object or reply to one. Body: `{ objectType, objectId, body, parentId? }`. */
  @Post()
  @ApiDoc({
    summary: "Start a thread on an object or reply to one",
    body: addBody,
  })
  @Requires("projects.read")
  async add(@Param("id") id: string, @Body() b: unknown, @Req() req: MslRequest) {
    return { comment: await this.comments.add(this.actor(req), parse(uuid, id), parse(addBody, b)) };
  }

  /** Purpose: change the text of one's own comment. Body: `{ body }`. */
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
    const { body: text } = parse(editBody, b);
    return {
      comment: await this.comments.edit(this.actor(req), parse(uuid, id), parse(uuid, commentId), text),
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
 * The notices of new comments and replies on the caller's projects, for the bell in a project's top bar: list
 * them and mark them read.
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

  /** Purpose: the caller's new comments, newest first, and how many there are. */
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
