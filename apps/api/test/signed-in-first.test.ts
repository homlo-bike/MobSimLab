import type { AddressInfo } from "node:net";
import express, { json } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SMALL_BODY_BYTES, signedInFirst } from "../src/http/signed-in-first";

let base: string;
let close: () => void;
let parsed = 0;

beforeAll(async () => {
  const app = express();
  app.use(
    "/big",
    signedInFirst(async (req) => req.header("x-who") === "ana"),
  );
  app.use("/big", json({ limit: "8mb" }), (req, res, next) => {
    parsed++;
    next();
  });
  app.post("/big", (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const post = (body: string, who?: string) =>
  fetch(`${base}/big`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(who ? { "x-who": who } : {}) },
    body,
  });

describe("large bodies are read only for a signed-in caller (M4)", () => {
  const large = JSON.stringify({ x: "a".repeat(SMALL_BODY_BYTES + 10) });

  it("refuses a large body from a caller who is not signed in without parsing it", async () => {
    const before = parsed;
    const res = await post(large);
    expect(res.status).toBe(401);
    expect(parsed).toBe(before);
  });

  it("reads a large body from a signed-in caller", async () => {
    expect((await post(large, "ana")).status).toBe(200);
  });

  it("lets a small body through to the route's own checks", async () => {
    expect((await post(JSON.stringify({ x: 1 }))).status).toBe(200);
  });
});
