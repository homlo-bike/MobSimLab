import { HttpException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config/env";
import { AccessGuard } from "../src/iam/access.guard";
import { MemoryBuckets, RATE_LIMIT_KEY } from "../src/iam/rate-limit.service";
import { BasemapsController } from "../src/basemaps/basemaps.controller";
import { MapLayersController } from "../src/basemaps/map-layers.controller";
import { PlacesController } from "../src/places/places.controller";
import { StreetNetworkController } from "../src/street-network/street-network.controller";

/** Security review L2: map-data reads have a per-user limit of their own. */
describe("map-data rate limit", () => {
  it("lets a full bucket's worth through, then refuses until it refills", () => {
    const b = new MemoryBuckets();
    const t0 = 1_000_000;
    for (let i = 0; i < 60; i++) expect(b.take("map:u1", 60, t0)).toBe(true);
    expect(b.take("map:u1", 60, t0)).toBe(false);
    // Another person has a bucket of their own.
    expect(b.take("map:u2", 60, t0)).toBe(true);
    // 60 a minute refills one a second.
    expect(b.take("map:u1", 60, t0 + 500)).toBe(false);
    expect(b.take("map:u1", 60, t0 + 1_600)).toBe(true);
    expect(b.take("map:u1", 60, t0 + 1_700)).toBe(false);
    // A minute later the bucket is full again, and never holds more than its size.
    for (let i = 0; i < 60; i++) expect(b.take("map:u1", 60, t0 + 600_000)).toBe(true);
    expect(b.take("map:u1", 60, t0 + 600_000)).toBe(false);
  });

  it("forgets full buckets once it holds many", () => {
    const b = new MemoryBuckets();
    for (let i = 0; i <= 10_001; i++) b.take(`map:${i}`, 60, 0);
    expect(b.size).toBe(10_002);
    b.take("map:late", 60, 120_000);
    expect(b.size).toBeLessThan(10);
  });

  it("marks every map-data route", () => {
    const marked = (target: object) => Reflect.getMetadata(RATE_LIMIT_KEY, target) as string | undefined;
    expect(marked(StreetNetworkController)).toBe("map");
    expect(marked(BasemapsController.prototype.esriTile)).toBe("map");
    expect(marked(MapLayersController.prototype.tile)).toBe("map");
    expect(marked(PlacesController.prototype.search)).toBe("map");
  });

  it("answers 429 with Retry-After once a person's map requests run out, for that person only", async () => {
    const headers: Record<string, string> = {};
    const config = {
      publicUrl: new URL("https://msl.example"),
      rateLimits: { authPerMinute: 10, writesPerMinute: 120, mapPerMinute: 60 },
    } as unknown as AppConfig;
    const sessions = {
      cookieName: "msl",
      resolve: async (token: string) => ({
        tokenHash: Buffer.alloc(0),
        actor: { userId: token, role: "viewer", status: "active" },
      }),
      ipHash: () => "h",
    };
    const guard = new AccessGuard(
      new Reflector(),
      sessions as never,
      { take: async () => true } as never,
      {} as never,
      config,
    );
    const ctx = (user: string) =>
      ({
        getHandler: () => StreetNetworkController.prototype.waterCrossings,
        getClass: () => StreetNetworkController,
        switchToHttp: () => ({
          getRequest: () => ({
            method: "GET",
            path: "/api/street-network/water-crossings",
            params: {},
            cookies: { msl: user },
            header: () => undefined,
          }),
          getResponse: () => ({ setHeader: (n: string, v: string) => (headers[n] = v) }),
        }),
      }) as never;
    for (let i = 0; i < 60; i++) await expect(guard.canActivate(ctx("u1"))).resolves.toBe(true);
    const refused = await guard.canActivate(ctx("u1")).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(429);
    expect(headers["Retry-After"]).toBe("1");
    await expect(guard.canActivate(ctx("u2"))).resolves.toBe(true);
  });
});
