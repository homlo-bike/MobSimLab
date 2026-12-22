import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recoloured, sideViewUrl } from "../src/features/fleet/sideViews";
import { SIDE_VIEW_PX_PER_M, VehicleSideView } from "../src/features/fleet/VehicleSideView";
import { TRAINS } from "../src/features/railways/trains";
import { VEHICLES } from "../src/features/street-lines/vehicles";

const ROOT = `${__dirname}/../../..`;
const ID = "skoda_15t-forcity-prague";
const SVG = readFileSync(`${ROOT}/vehicles/_schematics/${ID}.svg`, "utf8");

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

  it("names every drawing after a catalogue vehicle the line tools offer", () => {
    const ids = new Set([...TRAINS, ...VEHICLES].map((v) => v.id));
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
    // The scroll area is reachable by keyboard for trains wider than the panel.
    expect(screen.getByRole("group", { name: "Side view of Škoda 15T" }).tabIndex).toBe(0);
    expect(screen.getByTestId("vehicle-side-view").textContent).toBe("10 m");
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

  it("shows nothing for a vehicle without a drawing", () => {
    const { container } = render(
      <VehicleSideView vehicleId="no_such-vehicle" name="X" lengthM={12} colour="#000000" />,
    );
    expect(container.innerHTML).toBe("");
  });
});
