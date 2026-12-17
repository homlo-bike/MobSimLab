import { afterEach, describe, expect, it, vi } from "vitest";
import { keepEngine, type RailEditorEngine, takeKeptEngine } from "../src/features/railways/editorEngine";

const fakeEngine = () => ({ dispose: vi.fn() }) as unknown as RailEditorEngine & { dispose: () => void };
const tiles = () => ({ keys: new Set(["1/2"]), rails: true });

afterEach(() => {
  vi.useRealTimers();
  takeKeptEngine("none");
});

describe("the engine kept for the next editor", () => {
  it("is taken by the next editor of the same project, with its tiles, and not closed", () => {
    const e = fakeEngine();
    const t = tiles();
    keepEngine("p1", e, t);
    const got = takeKeptEngine("p1");
    expect(got?.engine).toBe(e);
    expect(got?.tiles).toBe(t);
    expect(e.dispose).not.toHaveBeenCalled();
    expect(takeKeptEngine("p1")).toBeNull();
  });

  it("is closed when another project opens, when another is kept, and after a minute", () => {
    vi.useFakeTimers();
    const a = fakeEngine();
    keepEngine("p1", a, tiles());
    expect(takeKeptEngine("p2")).toBeNull();
    expect(a.dispose).toHaveBeenCalledOnce();

    const b = fakeEngine();
    const c = fakeEngine();
    keepEngine("p1", b, tiles());
    keepEngine("p1", c, tiles());
    expect(b.dispose).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    expect(c.dispose).toHaveBeenCalledOnce();
    expect(takeKeptEngine("p1")).toBeNull();
  });

  it("is closed, not taken, once it stopped (the connection to the server was lost)", () => {
    const e = Object.assign(fakeEngine(), { stopped: () => true });
    keepEngine("p1", e, tiles());
    expect(takeKeptEngine("p1")).toBeNull();
    expect(e.dispose).toHaveBeenCalledOnce();
  });
});
