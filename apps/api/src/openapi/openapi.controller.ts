import { Controller, Get } from "@nestjs/common";
import { DiscoveryService } from "@nestjs/core";
import { BUILD_INFO } from "../config/build-info";
import { Requires } from "../iam/requires";
import { ApiDoc, ApiTag } from "./doc";
import { buildOpenApi, type ControllerClass } from "./spec";

/** The API reference as OpenAPI 3.1, for scripts and API tools (docs/api/README.md). */
@ApiTag("Reference", "This API's own description.")
@Controller("api/openapi.json")
export class OpenApiController {
  private cached: Record<string, unknown> | undefined;

  constructor(private readonly discovery: DiscoveryService) {}

  @Get()
  @Requires("instance.read")
  @ApiDoc({
    summary: "The OpenAPI 3.1 description of this API",
    description: "Every route of this instance, with its permission and the schemas of what it accepts.",
    returns: "An OpenAPI 3.1 document.",
  })
  get(): Record<string, unknown> {
    this.cached ??= buildOpenApi(
      this.discovery.getControllers().map((w) => w.metatype as unknown as ControllerClass),
      BUILD_INFO.version,
    );
    return this.cached;
  }
}
