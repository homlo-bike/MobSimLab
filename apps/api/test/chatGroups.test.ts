import { describe, expect, it } from "vitest";
import { BAD_TEAM, cleanTeams, groupsReach, isTeamName } from "../src/agents/chat-groups";

describe("group and team mentions of the agents chat", () => {
  it("reaches everyone with all, people with users, agent sessions with agents and their teams", () => {
    expect(groupsReach(["all"], false, [])).toBe(true);
    expect(groupsReach(["all"], true, [])).toBe(true);
    expect(groupsReach(["users"], false, [])).toBe(true);
    expect(groupsReach(["users"], true, ["tram"])).toBe(false);
    expect(groupsReach(["agents"], true, [])).toBe(true);
    expect(groupsReach(["agents"], false, [])).toBe(false);
    expect(groupsReach(["team:tram"], true, ["bus", "tram"])).toBe(true);
    expect(groupsReach(["team:tram"], true, ["bus"])).toBe(false);
    expect(groupsReach(["team:tram"], false, [])).toBe(false);
    expect(groupsReach([], true, ["tram"])).toBe(false);
  });

  it("keeps team names short, lower case and apart from the groups", () => {
    expect(cleanTeams([" Tram ", "tram", "rail-2"])).toEqual(["tram", "rail-2"]);
    expect(isTeamName("all")).toBe(false);
    expect(isTeamName("agents")).toBe(false);
    expect(() => cleanTeams(["tram rail"])).toThrow(BAD_TEAM);
    expect(() => cleanTeams(["x".repeat(31)])).toThrow(BAD_TEAM);
  });
});
