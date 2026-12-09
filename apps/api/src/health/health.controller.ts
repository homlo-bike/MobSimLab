import { Controller, Get } from "@nestjs/common";
import { Public } from "../iam/requires";
import { ApiDoc, ApiTag } from "../openapi/doc";

/** Liveness endpoint used by the container health check. Public, returns no internal details. */
@ApiTag("Health", "Whether the API is up.")
@Controller("api/health")
export class HealthController {
  /** Purpose: report that the API process is up. Output: `{ status: "ok" }`. */
  @Get()
  @ApiDoc({ summary: "Report that the API process is up", returns: '`{ status: "ok" }`.' })
  @Public()
  get(): { status: "ok" } {
    return { status: "ok" };
  }
}
