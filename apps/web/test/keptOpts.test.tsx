import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { readOpts, useKeptOpts } from "../src/features/railways/keptOpts";

const NEW_TRACK = { tracks: 2 as 1 | 2, level: "street", power: "auto", use: "running" };

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("settings for new tracks, kept across a reload (#338)", () => {
  it("gives the stored settings back after the editor is opened again", () => {
    const first = renderHook(() => useKeptOpts("msl.rail.new.p1.track", NEW_TRACK));
    act(() => first.result.current[1]({ ...NEW_TRACK, tracks: 1, power: "none" }));
    expect(first.result.current[0].power).toBe("none");
    first.unmount();
    // The reload: a new editor for the same project.
    const again = renderHook(() => useKeptOpts("msl.rail.new.p1.track", NEW_TRACK));
    expect(again.result.current[0]).toEqual({ ...NEW_TRACK, tracks: 1, power: "none" });
    // Another project starts from the defaults.
    const other = renderHook(() => useKeptOpts("msl.rail.new.p2.track", NEW_TRACK));
    expect(other.result.current[0]).toEqual(NEW_TRACK);
  });

  it("drops stored fields that are unknown or of another type, and survives broken storage", () => {
    localStorage.setItem("k", JSON.stringify({ tracks: "two", power: "none", extra: 1 }));
    expect(readOpts("k", NEW_TRACK)).toEqual({ ...NEW_TRACK, power: "none" });
    localStorage.setItem("k", "{not json");
    expect(readOpts("k", NEW_TRACK)).toEqual(NEW_TRACK);
    expect(readOpts(undefined, NEW_TRACK)).toBe(NEW_TRACK);
  });
});
