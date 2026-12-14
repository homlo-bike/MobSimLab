import { describe, expect, it } from "vitest";
import { agentLabel, cleanModel } from "../src/agents/agent-label";

describe("agentLabel", () => {
  it("shows the model in brackets after the name", () => {
    expect(agentLabel("bus n4", "Gemini")).toBe("bus n4 (Gemini)");
  });
  it("shows the name alone without a model", () => {
    expect(agentLabel("bus n4", null)).toBe("bus n4");
    expect(agentLabel("bus n4", "  ")).toBe("bus n4");
  });
  it("stores a model trimmed, empty as null, at most 40 characters", () => {
    expect(cleanModel(" Gemini ")).toBe("Gemini");
    expect(cleanModel("")).toBeNull();
    expect(cleanModel("x".repeat(50))).toHaveLength(40);
  });
});
