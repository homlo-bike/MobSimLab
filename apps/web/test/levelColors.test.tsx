import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLevelColors } from "../src/features/railways/mapLayers";
import { stationMarks } from "../src/features/railways/stationMarks";
import type { StationView } from "../src/features/railways/types";
import {
  DEFAULT_LEVEL_COLORS,
  levelColorsFrom,
  type PreferencesDoc,
  withLevelColor,
} from "../src/workspace/preferences";
import { VisualsSection } from "../src/workspace/VisualsSection";

afterEach(cleanup);

describe("level colours", () => {
  it("keeps the project's own level colours and drops ones equal to the default", () => {
    expect(levelColorsFrom(null)).toEqual(DEFAULT_LEVEL_COLORS);
    const doc = withLevelColor(null, "elevated", "#FF0000");
    expect(doc.visuals?.level_colors).toEqual({ elevated: "#ff0000" });
    expect(levelColorsFrom(doc).elevated).toBe("#ff0000");
    expect(levelColorsFrom(doc).underground).toBe(DEFAULT_LEVEL_COLORS.underground);
    expect(withLevelColor(doc, "elevated", null).visuals).toBeUndefined();
    expect(withLevelColor(null, "street", DEFAULT_LEVEL_COLORS.street).visuals).toBeUndefined();
  });

  it("sets a level colour in Project preferences, under Visuals", () => {
    const onPreferences = vi.fn();
    render(<VisualsSection preferences={null} editable onPreferences={onPreferences} />);
    fireEvent.change(screen.getByLabelText("Elevated +1"), { target: { value: "#00ff00" } });
    const doc = onPreferences.mock.calls[0]![0] as PreferencesDoc;
    expect(doc.visuals?.level_colors?.elevated).toBe("#00ff00");
  });

  it("colours a +1 track blue and a −1 track dark grey and dashed, the street level as before", () => {
    const paint = new Map<string, unknown>();
    const map = {
      getLayer: () => ({}),
      setPaintProperty: (id: string, prop: string, v: unknown) => paint.set(`${id} ${prop}`, v),
    } as unknown as MapLibreMap;
    setLevelColors(map, DEFAULT_LEVEL_COLORS);
    expect(paint.get("rd-z4-track-line line-color")).toBe(DEFAULT_LEVEL_COLORS.elevated);
    expect(paint.get("rd-z1-track-line line-color")).toBe(DEFAULT_LEVEL_COLORS.underground);
    expect(paint.get("rd-z1-track-line line-dasharray")).toBeTruthy();
    expect(paint.get("rd-z4-track-line line-dasharray")).toBeUndefined();
    expect(paint.get("rd-z4-edges line-color")).toBe(DEFAULT_LEVEL_COLORS.elevated);
    // Street level keeps its storage grey and rail colour.
    expect(JSON.stringify(paint.get("rd-z3-track-line line-color"))).toContain("storage");
    expect(paint.has("rd-z3-structures fill-color")).toBe(false);
    // Zoomed out, the corridor line takes the colour of its level.
    expect(JSON.stringify(paint.get("rd-corridors line-color"))).toContain(DEFAULT_LEVEL_COLORS.elevated2);
  });

  it("gives each station mark its level", () => {
    const st = (id: number) =>
      ({
        id,
        name: `S${id}`,
        tracks: 2,
        lonlat: [36.3, 33.5],
        mode: "regional_rail",
      }) as unknown as StationView;
    const marks = stationMarks([st(1), st(2)], [], [], 100, null, [
      { id: 1, level: "underground" },
      { id: 2, level: "elevated" },
    ]);
    expect(marks.features.map((f) => f.properties.z)).toEqual([1, 4]);
  });
});
