import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { APP_CONFIG } from "../config/config.module";
import type { AppConfig } from "../config/env";
import { DATABASE, type Database } from "../db/database";
import { readLimited, USER_AGENT } from "../gateway/public-fetch";
import { defaultOutbound, Outbound } from "../street-photos/outbound";

/** The largest profile picture kept. Providers' avatars are a few kilobytes. */
export const PICTURE_MAX_BYTES = 256 * 1024;
/** How long a kept picture counts as current before it is fetched again (so a change at the provider shows). */
export const PICTURE_REFRESH_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 5_000;
const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

/** A picture read in full. */
export interface Picture {
  type: string;
  body: Buffer;
}

/**
 * Purpose: the address a `picture` claim names, made absolute against the provider (Authentik's default avatar
 * is a path on its own host), or null when the claim is missing or not an http(s) or data: address.
 */
export function pictureUrl(claim: unknown, issuer: string): string | null {
  if (typeof claim !== "string" || claim.length === 0 || claim.length > 400_000) return null;
  if (/^data:/i.test(claim)) return claim;
  try {
    const u = new URL(claim, issuer);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** Purpose: decode a `data:image/...;base64,` address; null when it is not an image MobSimLab keeps. */
export function decodeDataUrl(url: string): Picture | null {
  const m = /^data:([a-z0-9.+/-]+)(;charset=[^;,]*)?(;base64)?,(.*)$/is.exec(url);
  if (!m) return null;
  const type = m[1]!.toLowerCase();
  if (!TYPES.has(type)) return null;
  const body = m[3] ? Buffer.from(m[4]!, "base64") : Buffer.from(decodeURIComponent(m[4]!), "utf8");
  return body.length > 0 && body.length <= PICTURE_MAX_BYTES ? { type, body } : null;
}

/**
 * The person's profile picture from their sign-in provider (the OIDC `picture` claim). It is fetched on the
 * server and kept with the account, so the browser loads it from MobSimLab only (no third-party request, no
 * change to the page's security policy). It is fetched at every sign-in and again, at most once an hour, while
 * the person uses the app, so a picture changed at the provider shows up without signing out.
 *
 * The provider's own host is trusted like the sign-in itself (it may be on the local network); any other host
 * (Gravatar, for example) goes through the outbound gateway's rules: https, public hosts only, a timeout and a
 * size limit.
 */
@Injectable()
export class PictureService {
  private readonly log = new Logger(PictureService.name);
  private readonly busy = new Set<string>();
  /** Requests to hosts other than the provider's (replaceable in tests). */
  outbound = new Outbound({ ...defaultOutbound(), timeoutMs: TIMEOUT_MS }, "The picture host");
  /** Requests to the provider's own host (replaceable in tests). */
  fetchImpl: typeof fetch = fetch;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Purpose: read the picture at an address. Output: the picture, or null when there is none to keep. */
  async read(url: string, hops = 0): Promise<Picture | null> {
    if (/^data:/i.test(url)) return decodeDataUrl(url);
    const issuer = this.config.oidc?.issuer;
    const own = issuer && new URL(url).origin === issuer.origin;
    let status: number;
    let type: string;
    let body: Buffer | null;
    if (own) {
      const res = await this.fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "image/*" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        const next = res.headers.get("location");
        return next && hops < 3 ? this.read(new URL(next, url).href, hops + 1) : null;
      }
      status = res.status;
      type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      body = await readLimited(res, PICTURE_MAX_BYTES);
    } else {
      const r = await this.outbound.get(url, "image/*", PICTURE_MAX_BYTES);
      ({ status, contentType: type, body } = r);
    }
    if (status < 200 || status >= 300 || !TYPES.has(type) || !body || body.length === 0) return null;
    return { type, body };
  }

  /**
   * Purpose: keep the picture a sign-in named (null: the provider names none, so any kept picture goes).
   * Side effects: fetches the picture and updates the account. A picture that cannot be fetched now leaves the
   * kept one in place. Never throws: a sign-in never fails over a picture.
   */
  async update(userId: string, url: string | null): Promise<void> {
    if (this.busy.has(userId)) return;
    this.busy.add(userId);
    try {
      if (!url) {
        await this.db
          .updateTable("iam.user")
          .set({
            picture_url: null,
            picture: null,
            picture_type: null,
            picture_hash: null,
            picture_checked_at: null,
          })
          .where("id", "=", userId)
          .execute();
        return;
      }
      let pic: Picture | null | undefined;
      try {
        pic = await this.read(url);
      } catch (e) {
        // Kept as it was; tried again within the hour.
        this.log.warn(`profile picture not fetched: ${e instanceof Error ? e.message : String(e)}`);
      }
      await this.db
        .updateTable("iam.user")
        .set({
          picture_url: url,
          picture_checked_at: new Date(),
          ...(pic !== undefined && {
            picture: pic?.body ?? null,
            picture_type: pic?.type ?? null,
            picture_hash: pic ? createHash("sha256").update(pic.body).digest("base64url").slice(0, 16) : null,
          }),
        })
        .where("id", "=", userId)
        .execute();
    } catch (e) {
      this.log.warn(`profile picture not kept: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.busy.delete(userId);
    }
  }

  /**
   * Purpose: fetch the picture again in the background when the kept one is over an hour old.
   * Inputs: the account's picture address and when it was last fetched.
   */
  refreshIfStale(userId: string, url: string | null, checkedAt: Date | null, now = new Date()): void {
    if (!url || (checkedAt && now.getTime() - checkedAt.getTime() < PICTURE_REFRESH_MS)) return;
    void this.update(userId, url);
  }
}
