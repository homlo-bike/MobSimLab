import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setOwnVehicles } from "../src/features/fleet/registry";
import type { OwnVehicle } from "../src/features/fleet/model";
import { recoloured, sideViewFacts, sideViewImage, sideViewUrl } from "../src/features/fleet/sideViews";
import { fallbackSideView } from "../src/features/fleet/sideViewTemplate";
import {
  LARGE_VIEW_PX_PER_M,
  SIDE_VIEW_PX_PER_M,
  VehicleSideView,
} from "../src/features/fleet/VehicleSideView";
import { TRAINS } from "../src/features/railways/trains";
import { VEHICLES } from "../src/features/street-lines/vehicles";
import { VESSELS } from "../src/kits/vessels";
import { CABINS } from "../src/kits/cabins";

const ROOT = `${__dirname}/../../..`;
const ID = "skoda_15t-forcity-prague";
const SVG = readFileSync(`${ROOT}/vehicles/_schematics/${ID}.svg`, "utf8");

/** An own tram, as the Own vehicles form makes it. */
const OWN: OwnVehicle = {
  id: "own-test-tram",
  name: "Test tram",
  mode: "tram",
  manufacturer: null,
  length_m: 32,
  width_m: 2.65,
  height_m: 3.5,
  floor_height_mm: 350,
  seats: 60,
  standing: 150,
  standing_density: null,
  top_speed_kmh: 70,
  energy: "overhead-dc",
  empty_mass_t: null,
  loaded_weight_t: null,
  power_kw: null,
  cars: 5,
  articulations: 4,
  axles_m: null,
  turning_circle_m: null,
  noise_delta_db: null,
  sources: [],
  notes: null,
  origin: "created",
};

/** The drawing as an <img> data URL decodes it. */
const decoded = (src: string) => decodeURIComponent(src.slice(src.indexOf(",") + 1));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("vehicle side views", () => {
  it("finds a drawing by vehicle id, and none for an unknown or own vehicle", () => {
    expect(sideViewUrl(ID)).toMatch(/skoda_15t-forcity-prague.*\.svg/);
    expect(sideViewUrl("no_such-vehicle")).toBeNull();
    expect(sideViewUrl(null)).toBeNull();
  });

  it("names every drawing after a catalogue vehicle the line tools, the ferry tool or the cable car tool offer", () => {
    const ids = new Set([...TRAINS, ...VEHICLES, ...VESSELS, ...CABINS].map((v) => v.id));
    const drawings = readdirSync(`${ROOT}/vehicles/_schematics`).filter((f) => f.endsWith(".svg"));
    expect(drawings.length).toBeGreaterThan(0);
    for (const f of drawings) expect(ids, f).toContain(f.slice(0, -".svg".length));
  });

  it("paints the body in the line's colour and leaves the other parts alone", () => {
    const out = recoloured(SVG, "#0a7f3f");
    const doc = new DOMParser().parseFromString(out, "image/svg+xml");
    const fills = [...doc.querySelectorAll(".line-colour")].map((e) => e.getAttribute("fill"));
    const strokes = [...doc.querySelectorAll(".line-colour-stroke")].map((e) => e.getAttribute("stroke"));
    expect(fills.length).toBeGreaterThan(0);
    expect(new Set([...fills, ...strokes])).toEqual(new Set(["#0a7f3f"]));
    // Glass and doors keep their colours.
    expect(out).toContain('fill="#1f2a36"');
    expect(out).toContain('fill="#3a4656"');
  });

  it("keeps the drawing's own colours for anything but a #rrggbb colour", () => {
    expect(recoloured(SVG, 'red" onload="x')).toBe(SVG);
    expect(recoloured(SVG, "")).toBe(SVG);
  });

  it("shows the drawing to the common scale in the line's colour, with only a 10 m ruler beside it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(SVG, { status: 200 })),
    );
    render(<VehicleSideView vehicleId={ID} name="Škoda 15T" lengthM={31.4} colour="#123456" />);
    const img = screen.getByRole("img", { name: "Side view of Škoda 15T" });
    expect(img.getAttribute("width")).toBe(String(Math.round(31.4 * SIDE_VIEW_PX_PER_M)));
    await waitFor(() => expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml/));
    expect(decoded(img.getAttribute("src")!)).toContain('class="line-colour" fill="#123456"');
    // The picture is a button (reachable by keyboard, so a long train scrolls sideways) that opens the larger view.
    expect(screen.getByRole("button", { name: "Enlarge Škoda 15T" })).toBeTruthy();
    expect(screen.getByTestId("vehicle-side-view").textContent).toBe("10 m");
  });

  it("opens a larger view of the whole coupled train, with its length and height", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(SVG, { status: 200 })),
    );
    render(<VehicleSideView vehicleId={ID} name="Škoda 15T" lengthM={31.4} colour="#123456" units={2} />);
    fireEvent.click(screen.getByRole("button", { name: "Enlarge Škoda 15T" }));
    const dialog = await screen.findByRole("dialog");
    const big = screen.getByTestId("vehicle-side-view-large");
    // Two units one behind the other, at the larger scale; one description for the whole train.
    const imgs = big.querySelectorAll("img");
    expect(imgs).toHaveLength(2);
    expect(imgs[0]!.getAttribute("width")).toBe(String(Math.round(31.4 * LARGE_VIEW_PX_PER_M)));
    expect(imgs[1]!.getAttribute("alt")).toBe("");
    await waitFor(() => expect(dialog.textContent).toContain("2 × 31.4 m = 62.8 m · height 3.6 m"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the plain drawing when the file cannot be fetched", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    // A fresh module, so no drawing fetched by an earlier test is cached.
    vi.resetModules();
    const fresh = await import("../src/features/fleet/sideViews");
    await expect(fresh.sideViewImage(ID, "#abcdef")).rejects.toThrow();
    render(<VehicleSideView vehicleId={ID} name="Škoda 15T" lengthM={31.4} colour="#abcdef" />);
    expect(screen.getByRole("img").getAttribute("src")).toBe(sideViewUrl(ID));
  });

  it("shows nothing for an unknown vehicle", () => {
    const { container } = render(
      <VehicleSideView vehicleId="no_such-vehicle" name="X" lengthM={12} colour="#000000" />,
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("fallback side views", () => {
  const ALLOWED = new Set([
    "svg",
    "title",
    "g",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "defs",
    "clipPath",
    "use",
  ]);

  /** The drawing spec's rules (vehicles/_schematics/README.md) that apply to a generated drawing. */
  function followsSpec(svg: string, lengthM: number, heightMm: number): void {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(doc.documentElement.getAttribute("viewBox")).toBe(`0 0 ${Math.round(lengthM * 1000)} ${heightMm}`);
    for (const el of doc.getElementsByTagName("*")) expect(ALLOWED, el.tagName).toContain(el.tagName);
    expect(doc.querySelectorAll(".line-colour").length).toBeGreaterThan(0);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  }

  it("draws every catalogue vehicle from its own numbers, to the spec", async () => {
    for (const v of [...TRAINS, ...VEHICLES]) {
      const facts = await sideViewFacts(v.id);
      expect(facts, v.id).not.toBeNull();
      const svg = fallbackSideView(facts!);
      followsSpec(svg, facts!.lengthM, Number(svg.match(/viewBox="0 0 \d+ (\d+)"/)![1]));
    }
  });

  it("uses the vehicle's height and splits it into its cars, joints and doors", () => {
    const facts = {
      mode: "metro" as const,
      lengthM: 92.1,
      heightM: 3.645,
      floorMm: 1105,
      cars: 4,
      articulations: null,
      doorsPerSide: 16,
      axlesM: null,
      energy: "third-rail",
    };
    const svg = fallbackSideView(facts);
    followsSpec(svg, 92.1, 3645);
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelectorAll("path.line-colour")).toHaveLength(4);
    // One centre line per double door.
    expect(doc.querySelectorAll('line[stroke="#111111"]')).toHaveLength(16);
  });

  it("draws a bus from its door side with an axle at each given position", () => {
    const svg = fallbackSideView({
      mode: "bus",
      lengthM: 12,
      heightM: 3.2,
      floorMm: 320,
      cars: 1,
      articulations: 0,
      doorsPerSide: 3,
      axlesM: [2.5, 8.1, 9.6],
      energy: "battery",
    });
    followsSpec(svg, 12, 3200);
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const hubs = [...doc.querySelectorAll('circle[fill="#8a8a8a"]')].map((c) => Number(c.getAttribute("cx")));
    // Facing right: positions are measured back from the front at the right edge.
    expect(hubs.sort((a, b) => a - b)).toEqual([2400, 3900, 9500]);
  });

  it("gives an own vehicle without a drawing its fallback, in the line's colour", async () => {
    setOwnVehicles([OWN]);
    try {
      const src = await sideViewImage(OWN.id, "#00aa55");
      expect(src).toMatch(/^data:image\/svg\+xml/);
      expect(decoded(src!)).toContain('class="line-colour" fill="#00aa55"');
    } finally {
      setOwnVehicles([]);
    }
  });
});
