import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ Marker: undefined }));

import { alreadyAdded, MapLayersConfig, type MapLayerService } from "../src/admin/MapLayersAdmin";
import {
  type Catalogue,
  type CatalogueService,
  MapServiceCatalogue,
  searchCatalogue,
  THEMES,
} from "../src/admin/MapServiceCatalogue";
import shipped from "../src/admin/map-services.generated.json";
import { pluginCodeEn as en } from "../src/i18n/plugin-code/en";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const service = (over: Partial<CatalogueService>): CatalogueService => ({
  id: "x",
  kind: "wms",
  name: "Orthophotos",
  country: "CH",
  region: "Switzerland",
  coverage: "Canton of Zürich, Switzerland",
  theme: "aerial",
  url: "https://wms.example.ch/ortho?map=a.map",
  layer: "ortho2024",
  showAs: "basemap",
  provider: "Canton of Zürich",
  attribution: "© Canton of Zürich",
  licence: "CC BY 4.0",
  terms: "https://example.ch/terms",
  checked: "2026-10-24",
  ...over,
});

const ortho = service({ id: "ortho" });
const zoning = service({
  id: "zoning",
  name: "Land-use zoning",
  country: "AT",
  region: "Austria",
  coverage: "Salzburg, Austria",
  theme: "zoning",
  url: "https://gis.example.at/wms",
  layer: "zones",
  showAs: "overlay",
  provider: "Land Salzburg",
  terms: "",
});
const world = service({
  id: "world",
  kind: "xyz",
  name: "Cloudless mosaic",
  country: "GLOBAL",
  region: "World",
  coverage: "Worldwide",
  url: "https://tiles.example.org/{z}/{y}/{x}.jpg",
  layer: "",
  licence: "CC BY-NC-SA 4.0",
});
const catalogue: Catalogue = {
  source: "https://github.com/OpenAEC-Foundation/Open-Infra-Studio",
  commit: "0",
  licence: "GPL-3.0-only",
  services: [ortho, zoning, world],
};

describe("the shipped catalogue", () => {
  const services = (shipped as Catalogue).services;

  it("holds only services the map layers can draw without a key, each with a licence", () => {
    expect(services.length).toBeGreaterThan(300);
    expect(new Set(services.map((s) => s.id)).size).toBe(services.length);
    for (const s of services) {
      expect(s.url.startsWith("https://"), s.id).toBe(true);
      expect(/[?&](api_?key|key|token)=/i.test(s.url), s.id).toBe(false);
      if (s.kind === "wms") expect(s.layer, s.id).not.toBe("");
      else expect(/\{z\}.*\{[xy]\}.*\{[xy]\}/.test(s.url), s.id).toBe(true);
      expect(s.licence, s.id).not.toBe("");
      expect(s.attribution.length, s.id).toBeGreaterThan(0);
      expect(s.attribution.length, s.id).toBeLessThanOrEqual(300);
      expect(s.terms === "" || s.terms.startsWith("https://"), s.id).toBe(true);
      expect(THEMES as readonly string[], s.id).toContain(s.theme);
    }
    expect((shipped as Catalogue).licence).toBe("GPL-3.0-only");
  });

  it("names every theme", () => {
    for (const th of THEMES) expect(en[`maplayers.cat.theme.${th}`]).toBeTruthy();
  });
});

describe("searchCatalogue", () => {
  const all = catalogue.services;

  it("filters by country and theme", () => {
    expect(searchCatalogue(all, { country: "AT", theme: "", text: "" })).toEqual([zoning]);
    expect(searchCatalogue(all, { country: "", theme: "aerial", text: "" })).toEqual([ortho, world]);
    expect(searchCatalogue(all, { country: "AT", theme: "aerial", text: "" })).toEqual([]);
  });

  it("finds every word in the name, place or provider, without accents, and the country in the user's language", () => {
    expect(searchCatalogue(all, { country: "", theme: "", text: "zurich ortho" })).toEqual([ortho]);
    expect(searchCatalogue(all, { country: "", theme: "", text: "salzburg" })).toEqual([zoning]);
    expect(searchCatalogue(all, { country: "", theme: "", text: "zurich salzburg" })).toEqual([]);
    const german = (c: string) => (c === "AT" ? "Österreich" : c);
    expect(searchCatalogue(all, { country: "", theme: "", text: "osterreich" }, german)).toEqual([zoning]);
  });
});

describe("MapServiceCatalogue", () => {
  it("lists the matches with licence and terms, and adds one", async () => {
    const onAdd = vi.fn();
    render(
      <MapServiceCatalogue
        added={(s) => s.id === "world"}
        busy={false}
        onAdd={onAdd}
        load={async () => catalogue}
      />,
    );
    expect(await screen.findByText("Services found: 3. Listed: 3.")).toBeTruthy();
    const countries = within(screen.getByLabelText("Country or region")).getAllByRole("option");
    expect(countries.map((o) => o.textContent)).toEqual(["All", "World", "Austria", "Switzerland"]);
    // The service already among the map layers cannot be added again.
    expect(screen.queryByRole("button", { name: "Add Cloudless mosaic" })).toBeNull();
    expect(screen.getByText("Added")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "zoning" } });
    expect(screen.getByText("Services found: 1. Listed: 1.")).toBeTruthy();
    expect(screen.getByText("Licence: CC BY 4.0 · Checked: 2026-10-24")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Terms of use" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add Land-use zoning" }));
    expect(onAdd).toHaveBeenCalledWith(zoning);

    fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Search by place, provider or name"), {
      target: { value: "nowhere" },
    });
    expect(screen.getByText("No service matches.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search by place, provider or name"), {
      target: { value: "zürich ortho" },
    });
    expect(screen.getByRole("link", { name: "Terms of use" }).getAttribute("href")).toBe(
      "https://example.ch/terms",
    );
    expect(screen.getByRole("link", { name: "Open Infra Studio" })).toBeTruthy();
  });

  it("lists 25 matches at first and the rest when asked", async () => {
    const many: Catalogue = {
      ...catalogue,
      services: Array.from({ length: 30 }, (_, i) => service({ id: `s${i}`, name: `Service ${i}` })),
    };
    render(<MapServiceCatalogue added={() => false} busy={false} onAdd={() => {}} load={async () => many} />);
    expect(await screen.findByText("Services found: 30. Listed: 25.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "List all" }));
    expect(screen.getByText("Services found: 30. Listed: 30.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "List all" })).toBeNull();
  });
});

describe("adding from the catalogue", () => {
  const added: MapLayerService = {
    id: "0b7d8a52-3c1e-4d1f-9a6b-1f2e3d4c5b6a",
    kind: "wms",
    name: "Land-use zoning",
    address: "gis.example.at/wms",
    auth: { type: "none", name: null },
    showAs: "overlay",
    attribution: "© Canton of Zürich",
    layers: [{ id: "zones", title: "Zones" }],
    addedAt: "2026-12-01T10:00:00Z",
    addedBy: "Alice",
    builtin: false,
    hidden: false,
  };

  it("knows a service by its address and layer", () => {
    expect(alreadyAdded([added], zoning)).toBe(true);
    expect(alreadyAdded([added], { ...zoning, layer: "other" })).toBe(false);
    expect(alreadyAdded([added], ortho)).toBe(false);
    const tiles = { ...added, kind: "xyz" as const, address: "tiles.example.org/{z}/{y}/{x}.jpg" };
    expect(alreadyAdded([tiles], world)).toBe(true);
  });

  it("sends the service with its layer, name and attribution, without a sign-in", async () => {
    let services: MapLayerService[] = [];
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (url === "/api/admin/map-layers" && init?.method === "POST") services = [added];
        if (url === "/api/basemaps") return new Response(JSON.stringify({ available: [] }), { status: 200 });
        return new Response(JSON.stringify({ services }), { status: 200 });
      }),
    );
    render(
      <MapLayersConfig csrfToken="csrf-1" meta="" onClose={() => {}} loadCatalogue={async () => catalogue} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Add Land-use zoning" }));
    await waitFor(() => expect(screen.getByText("gis.example.at/wms")).toBeTruthy());
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({
      kind: "wms",
      url: "https://gis.example.at/wms",
      auth: { type: "none" },
      name: "Land-use zoning",
      attribution: "© Canton of Zürich",
      showAs: "overlay",
      layers: ["zones"],
    });
    // It is now marked as added in the catalogue.
    expect(screen.queryByRole("button", { name: "Add Land-use zoning" })).toBeNull();
  });
});
