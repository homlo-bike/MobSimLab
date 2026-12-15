import { describe, expect, it } from "vitest";
import { savedTopology } from "../src/simulation/runs.service";

describe("the track layout saved with a simulation", () => {
  it("is the drawn railway's topology the run was sent", () => {
    expect(savedTopology('{"sections":[]}')).toBe('{"sections":[]}');
    expect(savedTopology('\n {"sections":[]}')).toBe('\n {"sections":[]}');
  });

  it("is none for a run without a railway, or on the example network, which is only a name", () => {
    expect(savedTopology(null)).toBeNull();
    expect(savedTopology("example:metro")).toBeNull();
    expect(savedTopology("")).toBeNull();
  });
});
