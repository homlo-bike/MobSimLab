import { describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config/env";
import type { Database } from "../src/db/database";
import { decodeDataUrl, PICTURE_MAX_BYTES, PictureService, pictureUrl } from "../src/auth/picture.service";
import { Outbound } from "../src/street-photos/outbound";

const ISSUER = "https://auth.example.org/application/o/mobsimlab/";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** A service with no database (only `read` is used) and the provider at `ISSUER`. */
function service(fetchImpl: typeof fetch, outboundFetch?: typeof fetch) {
  const config = { oidc: { issuer: new URL(ISSUER) } } as unknown as AppConfig;
  const s = new PictureService({} as Database, config);
  s.fetchImpl = fetchImpl;
  s.outbound = new Outbound(
    {
      timeoutMs: 1000,
      fetchImpl: outboundFetch ?? (() => Promise.reject(new Error("no outbound expected"))),
      resolveImpl: async () => ["93.184.216.34"],
    },
    "The picture host",
  );
  return s;
}

const image = (body: Buffer, type = "image/png") =>
  new Response(new Uint8Array(body), { status: 200, headers: { "content-type": type } });

describe("profile picture from the sign-in provider", () => {
  it("makes Authentik's relative avatar path absolute on the provider's host", () => {
    expect(pictureUrl("/static/dist/assets/images/user_default.png", ISSUER)).toBe(
      "https://auth.example.org/static/dist/assets/images/user_default.png",
    );
    expect(pictureUrl("https://secure.gravatar.com/avatar/abc", ISSUER)).toBe(
      "https://secure.gravatar.com/avatar/abc",
    );
    expect(pictureUrl("javascript:alert(1)", ISSUER)).toBeNull();
    expect(pictureUrl(undefined, ISSUER)).toBeNull();
    expect(pictureUrl("", ISSUER)).toBeNull();
  });

  it("decodes Authentik's initials avatar (an SVG data address) and refuses other data", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>AB</text></svg>';
    const pic = decodeDataUrl(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
    expect(pic?.type).toBe("image/svg+xml");
    expect(pic?.body.toString()).toBe(svg);
    expect(decodeDataUrl("data:text/html;base64,PGI+")).toBeNull();
    const big = Buffer.alloc(PICTURE_MAX_BYTES + 1).toString("base64");
    expect(decodeDataUrl(`data:image/png;base64,${big}`)).toBeNull();
  });

  it("reads a picture on the provider's own host directly, following its redirects", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/old")
        ? new Response(null, { status: 302, headers: { location: "/media/avatar.png" } })
        : image(PNG),
    ) as unknown as typeof fetch;
    const pic = await service(fetchImpl).read("https://auth.example.org/old");
    expect(pic).toEqual({ type: "image/png", body: PNG });
    expect(vi.mocked(fetchImpl).mock.calls[1]?.[0]).toBe("https://auth.example.org/media/avatar.png");
  });

  it("reads a picture on another host through the outbound rules, and only images", async () => {
    const outbound = vi.fn(async () => image(PNG, "image/jpeg")) as unknown as typeof fetch;
    const s = service(() => Promise.reject(new Error("not the provider")), outbound);
    expect(await s.read("https://secure.gravatar.com/avatar/abc")).toEqual({ type: "image/jpeg", body: PNG });
    const html = vi.fn(async () => image(Buffer.from("<html>"), "text/html")) as unknown as typeof fetch;
    expect(await service(() => Promise.reject(new Error()), html).read("https://x.example.com/a")).toBeNull();
    // Plain http to a host other than the provider is refused.
    await expect(s.read("http://secure.gravatar.com/avatar/abc")).rejects.toThrow();
  });
});
