import { describe, expect, it, vi } from "vitest";
import { MAX_COPIES, ProjectsController } from "../src/projects/projects.controller";
import type { ProjectsService } from "../src/projects/projects.service";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A plain copy request had no limit, and each held one of the API's 10 connections (code review 2026-12-30, S2). */
describe("project copies at the same time", () => {
  function setup() {
    const ends: (() => void)[] = [];
    const duplicate = vi.fn(
      (_a: unknown, source: string) =>
        new Promise((ok, fail) =>
          ends.push(() => (source === id(9) ? fail(new Error("no")) : ok({ source }))),
        ),
    );
    const c = new ProjectsController(
      { duplicate } as unknown as ProjectsService,
      { ipHash: () => "h" } as never,
    );
    const copy = (userId: string, source: number, prefer?: string) =>
      c.duplicate(
        id(source),
        {},
        { session: { actor: { userId, role: "user" } }, headers: prefer ? { prefer } : {} } as never,
        { status: vi.fn() } as never,
      );
    return { copy, duplicate, ends };
  }

  it("counts plain and background copies of one person together", async () => {
    const { copy, ends } = setup();
    const plain = copy("ana", 1);
    expect(await copy("ana", 2, "respond-async")).toHaveProperty("job");
    await expect(copy("ana", 1)).rejects.toMatchObject({ status: 409, message: /already being made/ });
    await expect(copy("ana", 3)).rejects.toMatchObject({ status: 409, message: /2 projects being copied/ });
    await expect(copy("ana", 3, "respond-async")).rejects.toMatchObject({ status: 409 });
    ends[0]!();
    await plain;
    const failing = copy("ana", 9);
    await vi.waitFor(() => expect(ends).toHaveLength(3));
    ends[2]!();
    await expect(failing).rejects.toThrow("no");
    // A failed copy makes room too.
    const next = copy("ana", 1);
    await vi.waitFor(() => expect(ends).toHaveLength(4));
    ends.forEach((e) => e());
    await next;
  });

  it("runs only a few for everyone, the others in turn", async () => {
    const { copy, duplicate, ends } = setup();
    const all = Array.from({ length: MAX_COPIES + 2 }, (_, i) => copy(`user${i}`, i));
    await new Promise((r) => setTimeout(r, 5));
    expect(duplicate).toHaveBeenCalledTimes(MAX_COPIES);
    for (let i = 0; i < all.length; i++) {
      await vi.waitFor(() => expect(ends.length).toBeGreaterThan(i));
      ends[i]!();
    }
    await Promise.all(all);
    expect(duplicate).toHaveBeenCalledTimes(MAX_COPIES + 2);
  });
});
