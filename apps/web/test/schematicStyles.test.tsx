import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { interchangeLinks, spaceInterchanges } from "../src/features/schematic/interchanges";
import type { SchematicNetwork } from "../src/features/schematic/lines";
import { Schematic } from "../src/features/schematic/Schematic";
import { RAILWAY, STREET_LINES } from "./fixtures/schematic";

vi.mock("../src/features/schematic/logo", () => ({
  readLogo: vi.fn(async () => ({ src: "data:image/png;base64,AAAA", w: 96, h: 48 })),
}));

afterEach(cleanup);

const station = (key: string, name: string, lonlat: [number, number]) => ({ key, name, lonlat, parts: [] });

describe("interchanges between separate stations", () => {
  it("joins stations with the same name within walking distance", () => {
    const net = {
      stations: [
        station("a", "Hauptbahnhof", [13.369, 52.525]),
        station("b", "hauptbahnhof ", [13.371, 52.526]),
        station("c", "Hauptbahnhof", [13.45, 52.52]),
        station("d", "Zoo", [13.3695, 52.5251]),
      ],
      lines: [],
    } as unknown as SchematicNetwork;
    expect(interchangeLinks(net)).toEqual([[0, 1]]);
  });

  it("draws them the chosen distance apart, keeping a placed station where it is", () => {
    const pos: [number, number][] = [
      [0, 0],
      [10, 0],
      [100, 100],
    ];
    expect(spaceInterchanges(pos, [[0, 1]], 30, [false, false, false])).toEqual([
      [-10, 0],
      [20, 0],
      [100, 100],
    ]);
    expect(spaceInterchanges(pos, [[0, 1]], 30, [true, false, false])[1]).toEqual([30, 0]);
    expect(spaceInterchanges(pos, [[0, 1]], 0, [false, false, false])).toEqual(pos);
  });
});

describe("line colours and rivers", () => {
  it("draws a two-colour line as two stripes and saves the second colour", () => {
    const onDoc = vi.fn();
    const { unmount } = render(
      <Schematic railway={RAILWAY} streetLines={STREET_LINES} doc={null} onDoc={onDoc} projectName="A" />,
    );
    fireEvent.click(
      screen.getByRole("img", { name: "Schematic network map" }).querySelector('[data-line="street:0"]')!,
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Bus 22" })).getByRole("checkbox", { name: "Second colour" }),
    );
    expect(onDoc).toHaveBeenLastCalledWith(
      expect.objectContaining({ lineStyles: { "street:0": { color2: "#ffffff" } } }),
    );
    unmount();
    render(
      <Schematic
        railway={RAILWAY}
        streetLines={STREET_LINES}
        doc={{ pins: {}, labels: {}, lineStyles: { "street:0": { color2: "#ffcc00" } } }}
        projectName="A"
      />,
    );
    const map = screen.getByRole("img", { name: "Schematic network map" });
    const stripes = [...map.querySelectorAll('path[stroke="#ffcc00"]')];
    expect(stripes).toHaveLength(1);
    expect(stripes[0]!.getAttribute("stroke-width")).toBe("3");
  });

  it("offers the river style and the interchange spacing in the side panel", () => {
    const onDoc = vi.fn();
    render(
      <Schematic railway={RAILWAY} streetLines={STREET_LINES} doc={null} onDoc={onDoc} projectName="A" />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "River style" }), { target: { value: "wide" } });
    expect(onDoc).toHaveBeenLastCalledWith(expect.objectContaining({ riverStyle: "wide" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Interchange spacing" }), {
      target: { value: "40" },
    });
    expect(onDoc).toHaveBeenLastCalledWith(expect.objectContaining({ interchangeGap: 40 }));
  });
});

describe("subtitle and logo", () => {
  it("saves a subtitle and a logo, and draws them", async () => {
    const onDoc = vi.fn();
    const { unmount } = render(
      <Schematic railway={RAILWAY} streetLines={STREET_LINES} doc={null} onDoc={onDoc} projectName="A" />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Subtitle" }), {
      target: { value: "Network 2030" },
    });
    expect(onDoc).toHaveBeenLastCalledWith(expect.objectContaining({ subtitle: "Network 2030" }));
    const file = new File(["x"], "logo.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Logo"), { target: { files: [file] } });
    await waitFor(() =>
      expect(onDoc).toHaveBeenLastCalledWith(
        expect.objectContaining({ logo: { src: "data:image/png;base64,AAAA", w: 96, h: 48 } }),
      ),
    );
    unmount();
    render(
      <Schematic
        railway={RAILWAY}
        streetLines={STREET_LINES}
        doc={{
          pins: {},
          labels: {},
          subtitle: "Network 2030",
          logo: { src: "data:image/png;base64,AAAA", w: 96, h: 48 },
        }}
        onDoc={onDoc}
        projectName="A"
      />,
    );
    const map = screen.getByRole("img", { name: "Schematic network map" });
    expect(within(map).getByText("Network 2030")).toBeTruthy();
    expect(map.querySelector("image")!.getAttribute("width")).toBe("96");
    fireEvent.click(screen.getByRole("button", { name: "Remove logo" }));
    expect(onDoc).toHaveBeenLastCalledWith(expect.objectContaining({ logo: undefined }));
  });
});

describe("badges and icons placed on the map", () => {
  it("adds a line badge and an icon, draws them and removes them", () => {
    const onDoc = vi.fn();
    const { unmount } = render(
      <Schematic railway={RAILWAY} streetLines={STREET_LINES} doc={null} onDoc={onDoc} projectName="A" />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Add line badge" }), {
      target: { value: "street:0" },
    });
    expect(onDoc).toHaveBeenLastCalledWith(
      expect.objectContaining({ placed: [expect.objectContaining({ kind: "badge", line: "street:0" })] }),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Add icon" }), { target: { value: "elevator" } });
    expect(onDoc).toHaveBeenLastCalledWith(
      expect.objectContaining({ placed: [expect.objectContaining({ kind: "icon", icon: "elevator" })] }),
    );
    unmount();
    render(
      <Schematic
        railway={RAILWAY}
        streetLines={STREET_LINES}
        doc={{
          pins: {},
          labels: {},
          placed: [
            { id: "b", kind: "badge", line: "street:0" },
            { id: "i", kind: "icon", icon: "elevator", at: [0, 0] },
          ],
        }}
        onDoc={onDoc}
        projectName="A"
      />,
    );
    const map = screen.getByRole("img", { name: "Schematic network map" });
    expect(map.querySelector('[data-placed="b"] text')!.textContent).toBe("Bus 22");
    expect(map.querySelector('[data-placed="i"] circle')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Bus 22" }));
    expect(onDoc).toHaveBeenLastCalledWith(
      expect.objectContaining({ placed: [expect.objectContaining({ id: "i" })] }),
    );
  });
});

describe("city styles", () => {
  it("saves the city style and draws rings at interchanges in the London style", () => {
    const onDoc = vi.fn();
    const { unmount } = render(
      <Schematic railway={RAILWAY} streetLines={STREET_LINES} doc={null} onDoc={onDoc} projectName="A" />,
    );
    const bars = screen
      .getByRole("img", { name: "Schematic network map" })
      .querySelectorAll('line[stroke="var(--diagram-paper, #ffffff)"]').length;
    expect(bars).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("combobox", { name: "City style" }), { target: { value: "london" } });
    expect(onDoc).toHaveBeenLastCalledWith(expect.objectContaining({ mapStyle: "london" }));
    unmount();
    render(
      <Schematic
        railway={RAILWAY}
        streetLines={STREET_LINES}
        doc={{ pins: {}, labels: {}, mapStyle: "london" }}
        projectName="A"
      />,
    );
    const map = screen.getByRole("img", { name: "Schematic network map" });
    expect(map.querySelectorAll('circle[stroke="var(--diagram-ink, #1e293b)"]').length).toBeGreaterThan(0);
  });
});
