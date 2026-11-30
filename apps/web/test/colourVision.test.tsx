import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  COLOUR_VISION_MATRIX,
  ColourVisionPicker,
  colourVisionStyle,
  setColourVision,
  useColourVision,
} from "../src/map/colourVision";

afterEach(() => {
  cleanup();
  setColourVision("none");
});

/** Something drawn through the preview, as the map and the schematic are. */
function Shown() {
  return <div data-testid="shown" style={colourVisionStyle(useColourVision())} />;
}

describe("colour vision preview", () => {
  it("keeps white white and grey grey in every simulation", () => {
    for (const m of Object.values(COLOUR_VISION_MATRIX))
      for (const row of [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)])
        expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  });

  it("maps red and green close together for protanopia and deuteranopia, as the model says", () => {
    const apply = (m: readonly number[], c: [number, number, number]) =>
      [0, 3, 6].map((i) => m[i]! * c[0] + m[i + 1]! * c[1] + m[i + 2]! * c[2]);
    const apart = (m: readonly number[]) => {
      const [r, g] = [apply(m, [1, 0, 0]), apply(m, [0, 0.35, 0])];
      return Math.hypot(r[0]! - g[0]!, r[1]! - g[1]!, r[2]! - g[2]!);
    };
    // Pure red against a green of similar luminance, in linear RGB: far apart for normal vision.
    const normal = Math.hypot(1, 0.35);
    expect(apart(COLOUR_VISION_MATRIX.protanopia)).toBeLessThan(normal / 3);
    expect(apart(COLOUR_VISION_MATRIX.deuteranopia)).toBeLessThan(normal / 3);
    // Tritanopia keeps red and green apart.
    expect(apart(COLOUR_VISION_MATRIX.tritanopia)).toBeGreaterThan(normal / 2);
    // Without colours every channel is the same.
    const grey = apply(COLOUR_VISION_MATRIX.achromatopsia, [0.2, 0.5, 0.9]);
    expect(grey[0]).toBe(grey[1]);
    expect(grey[1]).toBe(grey[2]);
  });

  it("shows every view through the chosen preview and back to normal", () => {
    render(
      <>
        <ColourVisionPicker />
        <Shown />
      </>,
    );
    const shown = screen.getByTestId("shown");
    expect(shown.style.filter).toBe("");
    expect(document.getElementById("msl-cvd")).toBeNull();
    fireEvent.change(screen.getByLabelText("Colour vision preview"), { target: { value: "deuteranopia" } });
    expect(shown.style.filter).toContain("#msl-cvd-deuteranopia");
    // The filters are on the page once, one per simulation, with a full matrix each.
    const filters = document.querySelectorAll("#msl-cvd filter");
    expect(filters.length).toBe(4);
    const values = document.querySelector("#msl-cvd-deuteranopia feColorMatrix")!.getAttribute("values")!;
    expect(values.split(" ").length).toBe(20);
    expect(values.startsWith("0.367322 0.860646 -0.227968 0 0 ")).toBe(true);
    fireEvent.change(screen.getByLabelText("Colour vision preview"), { target: { value: "none" } });
    expect(shown.style.filter).toBe("");
    expect(document.querySelectorAll("#msl-cvd").length).toBe(1);
  });
});
