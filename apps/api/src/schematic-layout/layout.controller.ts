import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { Requires } from "../iam/requires";
import { parseNamed } from "../http/parse";
import { ApiDoc, ApiTag } from "../openapi/doc";
import { layoutBody, SchematicLayoutService } from "./layout.service";

const key = z.string().regex(/^[0-9a-f]{32}$/);

/**
 * The Schematic tab's network map laid out with LOOM. Members only: a layout costs the server up to a minute of
 * work. The body holds only stations and lines, no project data beyond what the tab draws.
 */
@ApiTag("Schematic", "The network map's layout.")
@Controller("api/schematic/layout")
export class SchematicLayoutController {
  constructor(private readonly layouts: SchematicLayoutService) {}

  /** Purpose: start the layout of a network (or answer the kept one). Output: `{ key, status, positions? }`. */
  @Post()
  @ApiDoc({
    summary: "Start the layout of a network map",
    description:
      "Body: `{ stations: [{ id, lonLat, notServing? }], edges: [{ from, to, lines: [{ id, color }] }] }`.",
    returns: "`{ key, status, positions?, error? }`; ask `GET /api/schematic/layout/{key}` until it is done.",
    body: layoutBody,
  })
  @HttpCode(200)
  @Requires("instance.read")
  start(@Body() body: unknown) {
    return this.layouts.start(parseNamed(layoutBody, body, true));
  }

  /** Purpose: a layout started before. Output: `{ key, status, positions?, error? }`; 404 when none is kept. */
  @Get(":key")
  @ApiDoc({
    summary: "A network map layout started before",
    returns: "`{ key, status, positions?, error? }`; 404 when it is not kept (start it again).",
    params: { key: "The key the start answered." },
  })
  @Requires("instance.read")
  status(@Param("key") k: string) {
    const v = this.layouts.status(parseNamed(key, k, true));
    if (!v) throw new NotFoundException();
    return v;
  }
}
