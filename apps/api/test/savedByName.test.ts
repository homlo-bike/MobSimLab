import { describe, expect, it } from "vitest";
import { savedBy, savedByName } from "../src/projects/drawing-rows";

describe("who saved a part last, as an agent is told it", () => {
  it("names the agent that saved it for its person (Syria, 23 Dec 2026)", () => {
    const by = savedBy({
      updated_by: "u1",
      updated_by_name: "Awesome Pie",
      agent_client: "Syria build (Claude)",
      agent_tool: "accept_rail_findings",
    });
    expect(by).toEqual({
      id: "u1",
      displayName: "Awesome Pie",
      agent: { client: "Syria build (Claude)", tool: "accept_rail_findings" },
    });
    expect(savedByName(by)).toBe("Syria build (Claude) (agent, for Awesome Pie)");
  });

  it("names the person when they saved it themselves, and nobody when no one is known", () => {
    const by = savedBy({
      updated_by: "u1",
      updated_by_name: "Awesome Pie",
      agent_client: null,
      agent_tool: null,
    });
    expect(by).toEqual({ id: "u1", displayName: "Awesome Pie" });
    expect(savedByName(by)).toBe("Awesome Pie");
    expect(savedByName(savedBy({ updated_by: null, updated_by_name: null }))).toBeNull();
    expect(savedByName({ id: "u1", displayName: null, agent: { client: "bus n4", tool: null } })).toBe(
      "bus n4 (agent, for its person)",
    );
  });
});
