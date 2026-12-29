import { Test } from "@nestjs/testing";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { EconomyModule } from "../src/economy/economy.module";
import {
  consistentPrices,
  countryQuery,
  EconomyService,
  economyChecked,
  namesCountry,
  parseCountry,
} from "../src/economy/economy.service";
import { ProjectDataCache } from "../src/projects/data-cache";
import { OverpassClient } from "../src/gateway/overpass.client";
import { WorldBankClient, WorldBankError, worldBankEndpoint } from "../src/gateway/worldbank.client";
import { OwidClient, owidEnergyUrl, parseGridIntensity } from "../src/gateway/owid.client";

const COUNTRIES = [
  { page: 1, pages: 1, per_page: 400, total: 4 },
  [
    {
      id: "DEU",
      iso2Code: "DE",
      name: "Germany",
      region: { id: "ECS", value: "Europe & Central Asia" },
      incomeLevel: { id: "HIC" },
    },
    { id: "USA", iso2Code: "US", name: "United States", region: { id: "NAC", value: "North America" } },
    { id: "EUU", iso2Code: "EU", name: "European Union", region: { id: "NA", value: "Aggregates" } },
    {
      id: "KEN",
      iso2Code: "KE",
      name: "Kenya",
      region: { id: "SSF", value: "Sub-Saharan Africa" },
      incomeLevel: { id: "LMC" },
    },
  ],
];

const series = (rows: Array<[string, number | null]>, iso3 = "DEU") => [
  { page: 1, pages: 1 },
  rows.map(([date, value]) => ({ date, value, countryiso3code: iso3, country: { id: "x", value: "x" } })),
];

/** A fake World Bank host answering from a table of URL fragments; counts requests. */
function fakeWorldBank(fail: Set<number> = new Set()) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL) => {
    const u = String(url);
    calls.push(u);
    if (fail.has(calls.length)) return new Response("busy", { status: 503 });
    let body: unknown;
    if (u.includes("/country?")) body = COUNTRIES;
    else if (u.includes("country/DEU/indicator/PA.NUS.PPP")) body = series([["2024", 0.72]]);
    else if (u.includes("country/DEU/indicator/PA.NUS.FCRF")) body = series([["2024", 0.924]]);
    else if (u.includes("country/USA/indicator/NY.GDP.DEFL.ZS"))
      body = series(
        [
          ["2025", 129.4],
          ["2024", 125.2],
          ["2023", 122.3],
          ["2026", null],
        ],
        "USA",
      );
    else if (u.includes("country/USA/indicator/PA.NUS")) body = series([["2024", 1]], "USA");
    else if (u.includes("country/KEN/indicator/NY.GDP.PCAP.PP.KD")) body = series([["2024", 6000]], "KEN");
    else if (u.includes("country/EUU/indicator/NY.GDP.PCAP.PP.KD")) body = series([["2025", 55000]], "EUU");
    else if (u.includes("country/KEN/indicator/SH.STA.TRAF.P5")) body = series([["2021", 28]], "KEN");
    else if (u.includes("country/EUU/indicator/SH.STA.TRAF.P5")) body = series([["2021", 5]], "EUU");
    else if (u.includes("country/KEN/indicator/NE.CON.PRVT.PP.KD")) body = series([["2023", 2e11]], "KEN");
    else if (u.includes("country/KEN/indicator/SP.POP.TOTL")) body = series([["2023", 5e7]], "KEN");
    else if (u.includes("country/KEN/indicator/SI.DST.")) body = series([["2021", 20]], "KEN");
    else if (u.includes("country/KEN/indicator/SP.DYN.AMRT.MA")) body = series([["2022", 300]], "KEN");
    else if (u.includes("country/KEN/indicator/SP.DYN.AMRT.FE")) body = series([["2023", 200]], "KEN");
    else if (u.includes("country/GBR/indicator/SP.DYN.AMRT.")) body = series([["2022", 70]], "GBR");
    else
      body = [
        {
          message: [{ id: "120", key: "Invalid value", value: "The provided parameter value is not valid" }],
        },
      ];
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const client = new WorldBankClient({ fetchImpl, sleep: async () => {}, endpoint: "https://wb.test/v2" });
  return { client, calls };
}

const overpass = {
  run: async (q: string) => {
    expect(q).toContain("is_in(");
    if (q.includes("is_in(-40.000000,-40.000000)")) return JSON.stringify({ elements: [] });
    return JSON.stringify({
      elements: [
        {
          type: "area",
          tags: { name: "Deutschland", "name:en": "Germany", "ISO3166-1:alpha3": "DEU", "ISO3166-1": "DE" },
        },
      ],
    });
  },
} as unknown as OverpassClient;

describe("World Bank client", () => {
  it("accepts only https endpoints", () => {
    expect(worldBankEndpoint({})).toBe("https://api.worldbank.org/v2");
    expect(worldBankEndpoint({ MOBSIMLAB_WORLDBANK_URL: "https://mirror.example/v2/" })).toBe(
      "https://mirror.example/v2",
    );
    expect(() => worldBankEndpoint({ MOBSIMLAB_WORLDBANK_URL: "http://mirror.example" })).toThrow();
  });

  it("reads the latest value and ranges, leaves out aggregates and empty years, and caches", async () => {
    const { client, calls } = fakeWorldBank();
    expect(await client.latest("deu", "PA.NUS.PPP")).toEqual({ year: 2024, value: 0.72 });
    expect(await client.range("USA", "NY.GDP.DEFL.ZS", 2023, 2026)).toEqual([
      { year: 2023, value: 122.3 },
      { year: 2024, value: 125.2 },
      { year: 2025, value: 129.4 },
    ]);
    expect((await client.countries()).map((c) => c.iso3)).toEqual(["DEU", "KEN", "USA"]);
    expect((await client.countries()).map((c) => c.income)).toEqual(["HIC", "LMC", null]);
    const n = calls.length;
    await client.latest("DEU", "PA.NUS.PPP");
    expect(calls.length).toBe(n);
  });

  it("retries a busy host, and rejects bad codes and unknown countries", async () => {
    const { client, calls } = fakeWorldBank(new Set([1]));
    expect(await client.latest("DEU", "PA.NUS.FCRF")).toEqual({ year: 2024, value: 0.924 });
    expect(calls.length).toBe(2);
    await expect(client.latest("D3U", "PA.NUS.PPP")).rejects.toBeInstanceOf(WorldBankError);
    await expect(client.latest("XXX", "PA.NUS.PPP")).rejects.toMatchObject({ status: 404 });
  });
});

const OWID_CSV = [
  "country,year,iso_code,population,carbon_intensity_elec,other",
  "Kenya,2023,KEN,1,80.5,x",
  "Kenya,2024,KEN,1,75.25,x",
  "Kenya,2025,KEN,1,,x",
  '"Europe, the continent",2024,,1,300,x',
  "European Union (27),2024,,1,210,x",
].join("\n");

const owidFake = () =>
  new OwidClient({
    url: "https://owid.test/energy.csv",
    sleep: async () => {},
    fetchImpl: (async () => new Response(OWID_CSV, { status: 200 })) as unknown as typeof fetch,
  });

describe("Our World in Data client", () => {
  it("keeps each country's latest grid intensity in kg per kWh, and the EU's", async () => {
    const t = parseGridIntensity(OWID_CSV);
    expect(t.get("KEN")).toEqual({ year: 2024, kgPerKwh: 0.07525 });
    expect(t.get("EUU")).toEqual({ year: 2024, kgPerKwh: 0.21 });
    expect(t.size).toBe(2);
    expect(await owidFake().grid("ken")).toEqual({ year: 2024, kgPerKwh: 0.07525 });
    expect(await owidFake().grid("XXX")).toBeNull();
    expect(() => owidEnergyUrl({ MOBSIMLAB_OWID_ENERGY_URL: "http://mirror.example" })).toThrow();
    expect(() => parseGridIntensity("a,b\n1,2")).toThrow();
  });
});

describe("country of a point", () => {
  it("builds the query and reads the codes", () => {
    expect(countryQuery(13.4, 52.52)).toContain("is_in(52.520000,13.400000)");
    expect(
      parseCountry(JSON.stringify({ elements: [{ tags: { "ISO3166-1": "KE", name: "Kenya" } }] })),
    ).toEqual({
      iso3: null,
      iso2: "KE",
      name: "Kenya",
    });
    expect(parseCountry(JSON.stringify({ elements: [] }))).toEqual({ iso3: null, iso2: null, name: null });
  });

  it("takes an Overpass error for a failure, not for open sea, and keeps only answers that name a country", () => {
    expect(() =>
      parseCountry(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out in "is_in"' })),
    ).toThrow(/Overpass: runtime error/);
    expect(namesCountry(JSON.stringify({ iso3: "SYR", iso2: "SY", name: "Syria" }))).toBe(true);
    expect(namesCountry(JSON.stringify({ iso3: null, iso2: null, name: null }))).toBe(false);
    expect(namesCountry("not json")).toBe(false);
  });

  it("asks again for a point kept with no country", async () => {
    const kept = new Map<string, string>([
      ["p1|country-at/36.1331,32.7769", '{"iso3":null,"iso2":null,"name":null}'],
    ]);
    const cache = new ProjectDataCache();
    vi.spyOn(cache, "get").mockImplementation(async (p, _k, key) => kept.get(`${p}|${key}`) ?? null);
    vi.spyOn(cache, "put").mockImplementation(async (p, _k, key, body) => void kept.set(`${p}|${key}`, body));
    const key = "country-at/36.1331,32.7769";
    let answer = { iso3: null as string | null, iso2: null as string | null, name: null as string | null };
    const fetch = vi.fn(async () => JSON.stringify(answer));
    // The kept empty answer is not used, and another empty one is not kept.
    expect((await cache.through("p1", "facts", key, fetch, namesCountry)).source).toBe("live");
    expect(fetch).toHaveBeenCalledTimes(1);
    answer = { iso3: "SYR", iso2: "SY", name: "Syria" };
    await cache.through("p1", "facts", key, fetch, namesCountry);
    expect(JSON.parse(kept.get(`p1|${key}`)!)).toMatchObject({ iso3: "SYR" });
    expect((await cache.through("p1", "facts", key, fetch, namesCountry)).source).toBe("cache");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("country at a point without Overpass", () => {
  const svc = (run: (q: string) => Promise<string>) =>
    new EconomyService({} as WorldBankClient, { run } as unknown as OverpassClient, {} as OwidClient);

  it("answers from the shipped borders and leaves Overpass alone", async () => {
    const run = vi.fn(async () => {
      throw new Error("offline");
    });
    const s = svc(run);
    expect(await s.countryAt(36.29, 33.51)).toMatchObject({ iso3: "SYR", iso2: "SY", name: "Syria" });
    expect(await s.countryAt(35.5, 33.89)).toMatchObject({ iso3: "LBN", iso2: "LB" });
    // Puerto Rico is the United States, as OpenStreetMap's admin level 2 has it.
    expect(await s.countryAt(-66.1, 18.4)).toMatchObject({ iso3: "USA", iso2: "US" });
    expect(run).not.toHaveBeenCalled();
  });

  it("asks Overpass where the borders place the point in no country", async () => {
    const run = vi.fn(async (q: string) => {
      expect(q).toContain("is_in(-40.000000,-40.000000)");
      return JSON.stringify({ elements: [] });
    });
    expect(await svc(run).countryAt(-40, -40)).toEqual({ iso3: null, iso2: null, name: null });
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("a PPP factor and exchange rate in one currency unit and year (SYR-B7)", () => {
  const v = (year: number, value: number) => ({ year, value });
  // World Bank values as published on 16 Dec 2026.
  it("takes the World Bank's conversion of GDP where the exchange rate is still in the old Syrian pound", () => {
    const got = consistentPrices(
      [v(2021, 4.173), v(2022, 8.0796)],
      [v(2021, 1256), v(2022, 2505.747)],
      [v(2021, 430146160000), v(2022, 890210160000)],
      [v(2021, 14892885528), v(2022, 23737634644)],
    );
    expect(got.ppp).toEqual(v(2022, 8.0796));
    expect(got.fx!.year).toBe(2022);
    expect(got.fx!.value).toBeCloseTo(37.502, 2);
    // The price level is about 0.22, not 0.003.
    expect(got.ppp!.value / got.fx!.value).toBeCloseTo(0.215, 3);
    expect(got.adjusted).toContain("redenomination");
  });

  it("turns a PPP factor kept in US$ into the local currency (Liberia)", () => {
    const got = consistentPrices(
      [v(2024, 0.4544)],
      [v(2024, 191.3067)],
      [v(2024, 4.75e9)],
      [v(2024, 4.75e9)],
    );
    expect(got.fx).toEqual(v(2024, 191.3067));
    expect(got.ppp!.value).toBeCloseTo(0.4544 * 191.3067, 6);
    expect(got.adjusted).toContain("US$");
  });

  it("uses the latest year that has both (Sudan's exchange rate ends in 2022, its PPP factor in 2025)", () => {
    const got = consistentPrices(
      [v(2022, 177.6), v(2025, 1290)],
      [v(2022, 559.6)],
      [v(2022, 2.0e13)],
      [v(2022, 2.0e13 / 559.6)],
    );
    expect(got).toEqual({ ppp: v(2022, 177.6), fx: v(2022, 559.6) });
  });

  it("leaves matching figures as published, and each one's latest when no year has both", () => {
    expect(
      consistentPrices([v(2024, 0.72)], [v(2024, 0.924)], [v(2024, 4.3e12)], [v(2024, 4.65e12)]),
    ).toEqual({
      ppp: v(2024, 0.72),
      fx: v(2024, 0.924),
    });
    expect(consistentPrices([v(2024, 0.72)], [v(2024, 0.924)], [], [])).toEqual({
      ppp: v(2024, 0.72),
      fx: v(2024, 0.924),
    });
    expect(consistentPrices([v(2011, 0.0001)], [v(2021, 2.1e6)], [], [])).toEqual({
      ppp: v(2011, 0.0001),
      fx: v(2021, 2.1e6),
    });
    expect(consistentPrices([], [], [], [])).toEqual({ ppp: null, fx: null });
  });

  it("tells figures kept before the check from checked ones", () => {
    expect(economyChecked('{"ppp":{"year":2022,"value":8.08}}')).toBe(false);
    expect(economyChecked('{"consistent":true}')).toBe(true);
    expect(economyChecked("not json")).toBe(false);
  });
});

describe("economy routes", () => {
  it("serve the country at a point, the country list and the indicators", async () => {
    const { client } = fakeWorldBank();
    const mod = await Test.createTestingModule({ imports: [EconomyModule] })
      .overrideProvider(WorldBankClient)
      .useValue(client)
      .overrideProvider(OverpassClient)
      .useValue(overpass)
      .overrideProvider(OwidClient)
      .useValue(owidFake())
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const http = () => request(app.getHttpServer());

    const at = await http().get("/api/economy/country-at?lon=13.4&lat=52.52").expect(200);
    expect(at.body).toMatchObject({ iso3: "DEU", name: "Germany" });
    expect(at.body.source.licence).toContain("OpenStreetMap");
    const sea = await http().get("/api/economy/country-at?lon=-40&lat=-40").expect(200);
    expect(sea.body.iso3).toBeNull();

    const list = await http().get("/api/economy/countries").expect(200);
    expect(list.body.countries).toHaveLength(3);

    const de = await http().get("/api/economy/indicators?code=DE&base=2023").expect(200);
    expect(de.body).toMatchObject({
      country: { iso3: "DEU", name: "Germany" },
      ppp: { year: 2024, value: 0.72 },
      fx: { year: 2024, value: 0.924 },
      consistent: true,
      usDeflator: { base: { year: 2023, value: 122.3 }, latest: { year: 2025, value: 129.4 } },
    });
    expect(de.body.source.licence).toBe("CC BY 4.0");

    // What the appraisal fits to the country; a series the World Bank lacks stays null.
    const ke = await http().get("/api/economy/appraisal?code=KE").expect(200);
    expect(ke.body).toMatchObject({
      country: { iso3: "KEN", region: "SSF" },
      gdpPpp: { year: 2024, value: 6000 },
      gdpPppEu: { year: 2025, value: 55000 },
      roadDeaths: { year: 2021, value: 28 },
      roadDeathsEu: { year: 2021, value: 5 },
      consumptionPpp: { year: 2023, value: 4000 },
      quintiles: { year: 2021, shares: [20, 20, 20, 20, 20] },
      // Men and women averaged, the older year; the United Kingdom's for the library's death rates (#305).
      adultMortality: { year: 2022, value: 250 },
      adultMortalityUk: { year: 2022, value: 70 },
      grid: { year: 2024, kgPerKwh: 0.07525 },
    });
    const de2 = await http().get("/api/economy/appraisal?code=DEU").expect(200);
    expect(de2.body).toMatchObject({
      gdpPpp: null,
      roadDeaths: null,
      quintiles: null,
      adultMortality: null,
      grid: null,
    });
    await http().get("/api/economy/appraisal?code=ZZZ").expect(404);

    await http().get("/api/economy/indicators?code=ZZZ").expect(404);
    await http().get("/api/economy/indicators?code=1").expect(400);
    await http().get("/api/economy/country-at?lon=200&lat=0").expect(400);
    await app.close();
  });
});
