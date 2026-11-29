import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { type MslRequest, SessionService } from "../auth/session.service";
import { Requires } from "../iam/requires";
import type { ProjectActor } from "../projects/projects.service";
import { DtmError } from "./iom-dtm.client";
import { IomDtmService } from "./iom-dtm.service";

const keyBody = z.strictObject({
  // DTM subscription keys are 32 hexadecimal characters; a little room for other key formats.
  apiKey: z
    .string()
    .trim()
    .min(20, "the IOM DTM API key is too short")
    .max(200, "the IOM DTM API key is too long")
    .regex(/^[A-Za-z0-9_-]+$/, "the IOM DTM API key has characters a key does not have"),
});
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dates are yyyy-mm-dd");
const figuresQuery = z.strictObject({
  level: z.enum(["0", "1", "2"]).transform((v) => Number(v) as 0 | 1 | 2),
  country: z.string().regex(/^[A-Z]{3}$/, "the country is its three-letter code"),
  operation: z.string().trim().min(1).max(200).optional(),
  from: day.optional(),
  to: day.optional(),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value ?? {});
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message));
  return r.data;
}

async function upstream<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof DtmError) throw new HttpException(e.message, e.status);
    throw e;
  }
}

/**
 * IOM DTM displacement figures (bundled plugin `org.mobsimlab.iom-dtm`): Admins save the DTM API key; members fetch
 * IDP figures through the API, which keeps the key on the server.
 */
@Controller("api")
export class IomDtmController {
  constructor(
    private readonly dtm: IomDtmService,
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

  /** Purpose: whether the DTM key is saved, its last four characters, and who saved it when. */
  @Get("admin/iom-dtm")
  @Requires("plugins.manage")
  async adminStatus() {
    return { iomDtm: await this.dtm.status() };
  }

  /** Purpose: save the DTM key once IOM accepts it. Body: `{ apiKey }`. The key is never sent back. */
  @Put("admin/iom-dtm")
  @Requires("plugins.manage")
  async setKey(@Body() body: unknown, @Req() req: MslRequest) {
    const b = parse(keyBody, body);
    return { iomDtm: await upstream(() => this.dtm.setKey(this.actor(req), b.apiKey)) };
  }

  /** Purpose: remove the DTM key; figures can no longer be fetched. */
  @Delete("admin/iom-dtm")
  @Requires("plugins.manage")
  async removeKey(@Req() req: MslRequest) {
    await this.dtm.removeKey(this.actor(req));
    return { iomDtm: await this.dtm.status() };
  }

  /** Purpose: whether figures can be fetched (an Admin has saved the key), and IOM's terms. */
  @Get("iom-dtm")
  @Requires("instance.read")
  async available() {
    return { available: await this.dtm.available(), termsUrl: (await this.dtm.status()).termsUrl };
  }

  /** Purpose: the countries DTM has data for. */
  @Get("iom-dtm/countries")
  @Requires("instance.read")
  async countries() {
    return { countries: await upstream(() => this.dtm.countries()) };
  }

  /** Purpose: DTM's operations (crises), each in one country. */
  @Get("iom-dtm/operations")
  @Requires("instance.read")
  async operations() {
    return { operations: await upstream(() => this.dtm.operations()) };
  }

  /** Purpose: IDPs per area and reporting date. Query: `level` 0–2, `country` (ISO3), `operation`, `from`, `to`. */
  @Get("iom-dtm/figures")
  @Requires("instance.read")
  async figures(@Query() query: unknown) {
    const q = parse(figuresQuery, query);
    return upstream(() => this.dtm.figures(q));
  }
}
