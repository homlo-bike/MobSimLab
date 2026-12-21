import { existsSync, readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { MslabUpload, mslabMaxBytes, mslabUpload } from "../src/mslab/upload";

/** An app with the upload middleware in front of a route that reports what it got. */
function app(maxBytes: number, signedIn = true) {
  const seen: { file?: string; content?: string } = {};
  const a = express();
  a.use(
    "/import",
    mslabUpload(maxBytes, async () => (signedIn ? "user-1" : null)),
  );
  a.post("/import", (req, res) => {
    const body = req.body as unknown;
    if (body instanceof MslabUpload) {
      seen.file = body.file;
      seen.content = readFileSync(body.file, "utf8");
      res.json({ bytes: body.bytes });
    } else res.status(401).json({ body: typeof body });
  });
  return { a, seen };
}

describe(".mslab uploads", () => {
  it("writes the upload to a temporary file and removes it once answered", async () => {
    const { a, seen } = app(1024);
    const r = await request(a)
      .post("/import")
      .set("Content-Type", "application/octet-stream")
      .send("hello file");
    expect(r.body).toEqual({ bytes: 10 });
    expect(seen.content).toBe("hello file");
    await new Promise((ok) => setTimeout(ok, 50));
    expect(existsSync(seen.file!)).toBe(false);
  });

  it("answers 413 for a file over the instance's limit", async () => {
    const { a } = app(8);
    const r = await request(a)
      .post("/import")
      .set("Content-Type", "application/octet-stream")
      .send("0123456789");
    expect(r.status).toBe(413);
    expect(r.body.message).toMatch(/larger than/);
  });

  it("does not read an upload from someone who is not signed in", async () => {
    const { a, seen } = app(1024, false);
    const r = await request(a).post("/import").set("Content-Type", "application/octet-stream").send("x");
    expect(r.status).toBe(401);
    expect(seen.file).toBeUndefined();
  });

  it("lets one person upload one file at a time (code review S3)", async () => {
    let release = () => {};
    const held = new Promise<void>((ok) => (release = ok));
    const a = express();
    a.use(
      "/import",
      mslabUpload(1024, async () => "user-1"),
    );
    a.post("/import", async (_req, res) => {
      await held;
      res.json({ ok: true });
    });
    const send = () =>
      request(a).post("/import").set("Content-Type", "application/octet-stream").send("file");
    const first = send().then((r) => r);
    await new Promise((ok) => setTimeout(ok, 100));
    const second = await send();
    expect(second.status).toBe(429);
    release();
    expect((await first).status).toBe(200);
    await new Promise((ok) => setTimeout(ok, 50));
    expect((await send()).status).toBe(200);
  });

  it("opens files up to 1 GB, or less where the instance says so", () => {
    expect(mslabMaxBytes({})).toBe(1024 * 1024 * 1024);
    expect(mslabMaxBytes({ MOBSIMLAB_MSLAB_MAX_MB: "300" })).toBe(300 * 1024 * 1024);
    // More than the format allows: the default here; the server refuses to start with it (checkEnvDataLimits).
    expect(mslabMaxBytes({ MOBSIMLAB_MSLAB_MAX_MB: "4096" })).toBe(1024 * 1024 * 1024);
  });
});
