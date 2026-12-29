import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CountryEconomy, EconomyApi } from "../src/features/costs/economy";
import type { CurrencyState } from "../src/features/costs/currency";
import type { Project, ProjectsApi } from "../src/projects/api";
import { ProjectPreferences } from "../src/workspace/ProjectPreferences";
import type { PreferencesDoc } from "../src/workspace/preferences";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const project: Project = {
  id: "prices-test",
  name: "Damascus metro",
  description: "",
  areaName: "Damascus",
  modes: ["metro"],
  myRole: "owner",
  viaPublic: false,
  owner: { id: "u1", displayName: null },
  memberCount: 1,
  visibility: "private",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  archivedAt: null,
};
const api = { update: async () => project, valueHistory: async () => [] } as unknown as ProjectsApi;

const SYRIA: CountryEconomy = {
  country: { iso3: "SYR", iso2: "SY", name: "Syrian Arab Republic" },
  ppp: { year: 2022, value: 0.81 },
  fx: { year: 2022, value: 25.06 },
  usDeflator: { base: { year: 2023, value: 100 }, latest: { year: 2025, value: 105 } },
  source: { name: "World Bank", note: "", licence: "CC BY 4.0", url: "https://data.worldbank.org/" },
};

function economy(): EconomyApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    countryAt: async () => ({ iso3: "SYR", iso2: "SY", name: "Syria" }),
    countries: async () => [
      { iso3: "DEU", iso2: "DE", name: "Germany" },
      { iso3: "SYR", iso2: "SY", name: "Syrian Arab Republic" },
    ],
    indicators: async (code) => {
      calls.push(code);
      return SYRIA;
    },
  };
}

function open(props: {
  preferences?: PreferencesDoc;
  currency?: CurrencyState;
  onPreferences?: (d: PreferencesDoc) => void;
  onCosts?: (d: { country?: string | null }) => void;
  econ?: EconomyApi;
}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 503 })),
  );
  render(
    <ProjectPreferences
      api={api}
      project={project}
      onSaved={() => {}}
      preferences={props.preferences ?? { values: {} }}
      onPreferences={props.onPreferences ?? (() => {})}
      costs={null}
      {...(props.onCosts ? { onCosts: props.onCosts } : {})}
      country="SY"
      economyApi={props.econ ?? economy()}
      {...(props.currency ? { currency: props.currency } : {})}
    />,
  );
  fireEvent.click(screen.getAllByRole("button", { name: "Country and prices" })[0]!);
}

describe("Project preferences: Country and prices", () => {
  it("chooses the country and the project's own PPP, exchange rate and price rise", async () => {
    const saved: PreferencesDoc[] = [];
    const onCosts = vi.fn();
    const econ = economy();
    open({ onPreferences: (d) => saved.push(d), onCosts, econ });
    await waitFor(() => expect(econ.calls).toContain("SY"));
    expect(await screen.findByText("World Bank (2022): 25.06")).toBeTruthy();
    expect(screen.getByText("World Bank (2022): 0.81")).toBeTruthy();
    expect(screen.getByText("World Bank (2025): 1.05")).toBeTruthy();

    fireEvent.change(await screen.findByRole("combobox", { name: "Country for prices" }), {
      target: { value: "DEU" },
    });
    expect(onCosts).toHaveBeenCalledWith({ country: "DEU" });

    const fx = screen.getByLabelText("SYP per US$ (exchange rate, vehicles)") as HTMLInputElement;
    // Empty: the World Bank's value is used and shown greyed.
    expect(fx.value).toBe("");
    expect(fx.placeholder).toBe("25.06");
    fireEvent.change(fx, { target: { value: "130,5" } });
    fireEvent.keyDown(fx, { key: "Enter" });
    expect(saved.at(-1)?.values["cost.country.fx"]).toBe(130.5);
    // Nonsense is not saved, and the field says why.
    const before = saved.length;
    fireEvent.change(fx, { target: { value: "-3" } });
    fireEvent.blur(fx);
    expect(saved).toHaveLength(before);
    expect(screen.getByRole("alert").textContent).toBe("Enter a number above 0.");
    expect(fx.getAttribute("aria-invalid")).toBe("true");
    expect(fx.value).toBe("-3");
    fireEvent.change(fx, { target: { value: "120" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes back to the World Bank's value", () => {
    const saved: PreferencesDoc[] = [];
    open({ preferences: { values: { "cost.country.ppp": 40 } }, onPreferences: (d) => saved.push(d) });
    const ppp = screen.getByLabelText(/per international \$ \(PPP/) as HTMLInputElement;
    expect(ppp.value).toBe("40");
    fireEvent.click(screen.getByRole("button", { name: "Use World Bank" }));
    expect(saved.at(-1)?.values["cost.country.ppp"]).toBeUndefined();
  });

  it("asks no second rate for the country's own currency, and one for another currency", async () => {
    const syp: CurrencyState = {
      currency: { code: "SYP", perUsd: 25.06, year: 2022, own: false },
      chosen: "SYP",
      worldBank: { year: 2022, value: 25.06 },
      status: "ok",
    };
    open({ preferences: { values: {}, currency: "SYP" }, currency: syp });
    expect(
      await screen.findByText("SYP is the country's own currency, so amounts use the exchange rate above."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("SYP per US$")).toBeNull();
    cleanup();

    const eur: CurrencyState = {
      currency: { code: "EUR", perUsd: 0.92, year: 2024, own: false },
      chosen: "EUR",
      worldBank: { year: 2024, value: 0.92 },
      status: "ok",
    };
    open({ preferences: { values: {}, currency: "EUR" }, currency: eur });
    expect(await screen.findByLabelText("EUR per US$")).toBeTruthy();
    expect(screen.getByText("World Bank official exchange rate (2024): 0.92")).toBeTruthy();
  });

  it("offers to move an earlier rate for the country's own currency to the exchange rate", async () => {
    const syp: CurrencyState = {
      currency: { code: "SYP", perUsd: 25.06, year: null, own: false },
      chosen: "SYP",
      worldBank: { year: 2022, value: 25.06 },
      status: "ok",
    };
    const saved: PreferencesDoc[] = [];
    open({
      preferences: { values: { "currency.per_usd": 13000 }, currency: "SYP" },
      currency: syp,
      onPreferences: (d) => saved.push(d),
    });
    expect(
      await screen.findByText(
        "The project's earlier rate of 13000 SYP per US$ is no longer used: the exchange rate above serves SYP.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/^In use now: 25.06 SYP per US\$\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use it above" }));
    expect(saved.at(-1)?.values).toEqual({ "cost.country.fx": 13000 });
  });

  it("labels a World Bank value the server corrected, and says why", async () => {
    const econ = economy();
    const adjusted = {
      ...SYRIA,
      adjusted:
        "The official exchange rate (2,505.7 per US$, 2022) is 100 times the World Bank's own conversion.",
    };
    econ.indicators = async () => adjusted;
    open({ econ });
    expect(await screen.findByText("World Bank 2022, corrected: 25.06")).toBeTruthy();
    expect(screen.getByText("World Bank (2022): 0.81")).toBeTruthy();
    expect(screen.getByText(/is 100 times the World Bank's own conversion/)).toBeTruthy();
  });

  it("saves nothing when a field is left unchanged", () => {
    const saved: PreferencesDoc[] = [];
    open({
      preferences: { values: { "cost.country.ppp": 1234.56789 } },
      onPreferences: (d) => saved.push(d),
    });
    const before = saved.length;
    const ppp = screen.getByLabelText(/per international \$ \(PPP/) as HTMLInputElement;
    fireEvent.focus(ppp);
    fireEvent.blur(ppp);
    fireEvent.keyDown(ppp, { key: "Enter" });
    expect(saved).toHaveLength(before);
  });
});
