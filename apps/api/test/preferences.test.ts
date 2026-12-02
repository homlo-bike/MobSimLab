import { describe, expect, it } from "vitest";
import { preferencesBody } from "../src/auth/auth.controller";

describe("account preferences", () => {
  it("keeps the project layers a person keeps shown, per project", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(preferencesBody.parse({ mapLayers: { [id]: ["tracks", "regions"] } })).toEqual({
      mapLayers: { [id]: ["tracks", "regions"] },
    });
    expect(preferencesBody.safeParse({ mapLayers: { [id]: ["buildings"] } }).success).toBe(false);
    expect(preferencesBody.safeParse({ mapLayers: { "not-a-project": [] } }).success).toBe(false);
  });

  it("keeps each project's map layer list: order, switches, opacity, blend and imagery day", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const stack = {
      order: ["helper:buildings", "element:tracks", "overlay:ogc-1-2", "base:labels", "base:map"],
      visible: { "element:regions": true, "element:tracks": false, "base:gibs-hls-sentinel-2": true },
      opacity: { "overlay:ogc-1-2": 0.5 },
      blend: { "overlay:ogc-1-2": "multiply" },
      day: { "base:gibs-hls-sentinel-2": "2026-11-30" },
    };
    expect(preferencesBody.parse({ mapLayers: { [id]: stack } })).toEqual({ mapLayers: { [id]: stack } });
    expect(preferencesBody.safeParse({ mapLayers: { [id]: { opacity: { "element:x": 2 } } } }).success).toBe(
      false,
    );
    expect(
      preferencesBody.safeParse({ mapLayers: { [id]: { blend: { "overlay:x": "dodge" } } } }).success,
    ).toBe(false);
    expect(preferencesBody.safeParse({ mapLayers: { [id]: { order: ["no kind"] } } }).success).toBe(false);
    expect(preferencesBody.safeParse({ mapLayers: { [id]: { day: { "base:x": "today" } } } }).success).toBe(
      false,
    );
  });

  it("keeps the message console switch and the kinds of message it shows", () => {
    expect(preferencesBody.parse({ messageConsole: true, consoleKinds: ["error", "agent"] })).toEqual({
      messageConsole: true,
      consoleKinds: ["error", "agent"],
    });
    expect(preferencesBody.safeParse({ consoleKinds: ["gossip"] }).success).toBe(false);
  });
});
