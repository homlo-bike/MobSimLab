import { Test } from "@nestjs/testing";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { CalendarModule } from "../src/calendar/calendar.module";
import { NagerClient } from "../src/gateway/nager.client";
import {
  callWeight,
  DEFAULT_OPENMETEO_URL,
  FREE_LIMITS,
  LIMITED_FOR_MS,
  limitedUntil,
  monthlyClimate,
  OpenMeteoClient,
  OpenMeteoError,
  openMeteoSettings,
} from "../src/gateway/openmeteo.client";

/** Two years of daily temperatures: each month's mean is its number, max 5 °C above, min 5 °C below ±1. */
function daily() {
  const time: string[] = [];
  const mean: number[] = [];
  const max: number[] = [];
  const min: number[] = [];
  for (const y of [1991, 1992])
    for (let m = 1; m <= 12; m++)
      for (let d = 1; d <= 28; d++) {
        time.push(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
        mean.push(m);
        max.push(m + 5 + (d % 2 ? 1 : -1));
        min.push(m - 5 + (d % 2 ? 1 : -1));
      }
  return { time, temperature_2m_mean: mean, temperature_2m_max: max, temperature_2m_min: min };
}

function fakeOpenMeteo(fail: Set<number> = new Set()) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL) => {
    calls.push(String(url));
    if (fail.has(calls.length)) return new Response("busy", { status: 503 });
    return new Response(JSON.stringify({ latitude: 52.5, longitude: 13.4, daily: daily() }), { status: 200 });
  }) as typeof fetch;
  const client = new OpenMeteoClient({
    fetchImpl,
    sleep: async () => {},
    endpoint: "https://meteo.test/v1/archive",
    apiKey: null,
  });
  return { client, calls };
}

describe("Open-Meteo client", () => {
  it("takes the endpoint and key from the environment, https only", () => {
    expect(openMeteoSettings({})).toEqual({
      endpoint: "https://archive-api.open-meteo.com/v1/archive",
      apiKey: null,
    });
    expect(
      openMeteoSettings({
        MOBSIMLAB_OPENMETEO_URL: "https://customer-archive-api.open-meteo.com/v1/archive/",
        MOBSIMLAB_OPENMETEO_APIKEY: "k",
      }),
    ).toEqual({ endpoint: "https://customer-archive-api.open-meteo.com/v1/archive", apiKey: "k" });
    expect(() => openMeteoSettings({ MOBSIMLAB_OPENMETEO_URL: "http://meteo.example" })).toThrow();
  });

  it("prefers the key in the secret file to the environment", () => {
    const files: Record<string, string> = { "/s/openmeteo_api_key": "from-file\n" };
    const read = (p: string) => {
      if (!(p in files)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return files[p]!;
    };
    expect(
      openMeteoSettings({ MOBSIMLAB_SECRETS_DIR: "/s", MOBSIMLAB_OPENMETEO_APIKEY: "from-env" }, read).apiKey,
    ).toBe("from-file");
    expect(
      openMeteoSettings({ MOBSIMLAB_SECRETS_DIR: "/t", MOBSIMLAB_OPENMETEO_APIKEY: "from-env" }, read).apiKey,
    ).toBe("from-env");
  });

  it("works out each month's averages and spreads, skipping missing days", () => {
    const d = daily();
    const months = monthlyClimate(
      d.time,
      d.temperature_2m_mean.map((v, i) => (i === 0 ? null : v)),
      d.temperature_2m_max,
      d.temperature_2m_min,
    );
    expect(months).toHaveLength(12);
    expect(months[6]).toEqual({ mean_c: 7, max_c: 12, min_c: 2, max_sd_c: 1, min_sd_c: 1 });
    expect(() => monthlyClimate([], [], [], [])).toThrow();
  });

  it("rounds the place, asks for 1991–2020, retries a busy host and caches", async () => {
    const { client, calls } = fakeOpenMeteo(new Set([1]));
    const c = await client.climate(52.5213, 13.4049);
    expect(c).toMatchObject({ lat: 52.5, lon: 13.4, from_year: 1991, to_year: 2020 });
    expect(calls).toHaveLength(2);
    const u = new URL(calls[0]!);
    expect(u.searchParams.get("latitude")).toBe("52.5");
    expect(u.searchParams.get("start_date")).toBe("1991-01-01");
    expect(u.searchParams.get("end_date")).toBe("2020-12-31");
    expect(u.searchParams.has("apikey")).toBe(false);
    await client.climate(52.49, 13.41);
    expect(calls).toHaveLength(2);
    expect(() => client.climate(91, 0)).toThrow();
  });

  it("does not wait through retries for a timeout", async () => {
    const calls: string[] = [];
    const client = new OpenMeteoClient({
      fetchImpl: ((url: string, init: RequestInit) => {
        calls.push(url);
        return new Promise((_, reject) =>
          init.signal!.addEventListener("abort", () => reject(new Error("aborted"))),
        );
      }) as unknown as typeof fetch,
      sleep: async () => {},
      timeoutMs: 5,
      endpoint: "https://meteo.test/v1/archive",
      apiKey: null,
    });
    await expect(client.climate(35, 38)).rejects.toMatchObject({ status: 504 });
    expect(calls).toHaveLength(1);
  });

  /** A client whose Open-Meteo answers 429 with `reason`, at the time `clock.t`. */
  function limitedClient(reason: string, clock: { t: number }, calls: string[]) {
    return new OpenMeteoClient({
      fetchImpl: (async (url: string) => {
        calls.push(url);
        return new Response(JSON.stringify({ reason, error: true }), { status: 429 });
      }) as unknown as typeof fetch,
      sleep: async () => {},
      now: () => clock.t,
      endpoint: "https://meteo.test/v1/archive",
      apiKey: null,
    });
  }

  it("does not ask again for a while after Open-Meteo's minutely request limit, and says why", async () => {
    const clock = { t: 0 };
    const calls: string[] = [];
    const client = limitedClient(
      "Minutely API request limit exceeded. Please try again in one minute.",
      clock,
      calls,
    );
    const limit = { status: 503, message: expect.stringMatching(/Minutely API request limit exceeded/) };
    await expect(client.climate(35, 38)).rejects.toMatchObject(limit);
    expect(calls).toHaveLength(1);
    await expect(client.climate(33, 36)).rejects.toMatchObject(limit);
    expect(calls).toHaveLength(1);
    clock.t += LIMITED_FOR_MS;
    await expect(client.climate(33, 36)).rejects.toMatchObject(limit);
    expect(calls).toHaveLength(2);
  });

  it("does not ask again until the next UTC day after Open-Meteo's daily request limit", async () => {
    const clock = { t: Date.UTC(2026, 11, 15, 11, 50) };
    const calls: string[] = [];
    const client = limitedClient(
      "Daily API request limit exceeded. Please try again tomorrow.",
      clock,
      calls,
    );
    const limit = { status: 503, message: expect.stringMatching(/Daily API request limit exceeded/) };
    await expect(client.climate(35, 38)).rejects.toMatchObject(limit);
    expect(calls).toHaveLength(1);
    clock.t += LIMITED_FOR_MS;
    await expect(client.climate(33, 36)).rejects.toMatchObject(limit);
    clock.t = Date.UTC(2026, 11, 15, 23, 59, 59);
    await expect(client.climate(33, 36)).rejects.toMatchObject(limit);
    expect(calls).toHaveLength(1);
    clock.t = Date.UTC(2026, 11, 16, 0, 0);
    await expect(client.climate(33, 36)).rejects.toMatchObject(limit);
    expect(calls).toHaveLength(2);
  });

  it("waits a minute or hour limit for a while and a daily limit until the next UTC day", () => {
    const at = Date.UTC(2026, 11, 15, 23, 58);
    expect(limitedUntil(at, LIMITED_FOR_MS, "Hourly API request limit exceeded.")).toBe(at + LIMITED_FOR_MS);
    expect(limitedUntil(at, LIMITED_FOR_MS, "answered 429")).toBe(at + LIMITED_FOR_MS);
    expect(limitedUntil(at, LIMITED_FOR_MS, "Daily API request limit exceeded.")).toBe(
      Date.UTC(2026, 11, 16),
    );
  });

  it("counts a request as Open-Meteo does: thirty years of three temperatures are about 235 calls", () => {
    expect(callWeight(10_957, 3)).toBeCloseTo(234.8, 1);
    expect(callWeight(7, 3)).toBe(1);
  });

  it("spaces requests to the free API to stay within its limits, and refuses one that would wait too long", async () => {
    const clock = { t: Date.UTC(2026, 11, 22, 18, 27) };
    const waits: number[] = [];
    const calls: string[] = [];
    const client = new OpenMeteoClient({
      fetchImpl: (async (url: string) => {
        calls.push(url);
        return new Response(JSON.stringify({ daily: daily() }), { status: 200 });
      }) as unknown as typeof fetch,
      sleep: async (ms) => {
        waits.push(ms);
      },
      now: () => clock.t,
      endpoint: DEFAULT_OPENMETEO_URL,
      apiKey: null,
    });
    // 22 climate zones asked for at once: two fit in a minute (2 × 235 of 600), so they go 30 s apart, and the ones
    // that would wait longer than 45 s are refused at once, without asking.
    const zones = Array.from({ length: 22 }, (_, i) => client.climate(33 + i * 0.1, 36));
    const got = await Promise.allSettled(zones);
    expect(got.filter((g) => g.status === "fulfilled")).toHaveLength(2);
    expect(waits).toEqual([30_000]);
    expect(calls).toHaveLength(2);
    const refused = got.find((g) => g.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ status: 503 });
    expect(String(refused.reason.message)).toMatch(/limit/);

    // Asked one after the other as a zone list is, every one goes; about twenty fit in an hour (5,000 calls), then
    // the hour is spent and the next is refused at once.
    for (let i = 0; i < 40; i++) {
      await client.climate(40 + i * 0.1, 36).catch(() => undefined);
      clock.t += 30_000;
    }
    expect(calls.length).toBe(Math.floor(FREE_LIMITS[1].calls / callWeight(10_957, 3)));
  });

  it("tries a request to the free API once, and does not send one that waited while the service began refusing", async () => {
    const clock = { t: 0 };
    const calls: string[] = [];
    let status = 502;
    const client = new OpenMeteoClient({
      fetchImpl: (async (url: string) => {
        calls.push(url);
        return status === 429
          ? new Response(JSON.stringify({ reason: "Minutely API request limit exceeded." }), { status })
          : new Response("busy", { status });
      }) as unknown as typeof fetch,
      // The wait for a turn lets the requests under way finish first.
      sleep: async (ms) => {
        await new Promise((r) => setTimeout(r, 1));
        clock.t += ms;
      },
      now: () => clock.t,
      endpoint: DEFAULT_OPENMETEO_URL,
      apiKey: null,
    });
    await expect(client.climate(33, 36)).rejects.toMatchObject({
      status: 502,
      message: "Open-Meteo answered 502",
    });
    expect(calls).toHaveLength(1);
    // The second asks at once and is refused (429); the third, waiting its turn meanwhile, is then not sent.
    status = 429;
    clock.t += 30_000;
    const second = client.climate(34, 36);
    const third = client.climate(35, 36);
    await expect(second).rejects.toMatchObject({ status: 503 });
    await expect(third).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(2);
    // The one not sent gave its turn back: only the two sent count against the hour and the day.
    expect((client as unknown as { turns: unknown[] }).turns).toHaveLength(2);
  });

  it("does not space requests to another endpoint or with an API key", async () => {
    const waits: number[] = [];
    const client = new OpenMeteoClient({
      fetchImpl: (async () =>
        new Response(JSON.stringify({ daily: daily() }), { status: 200 })) as unknown as typeof fetch,
      sleep: async (ms) => {
        waits.push(ms);
      },
      endpoint: DEFAULT_OPENMETEO_URL,
      apiKey: "key",
    });
    await Promise.all(Array.from({ length: 10 }, (_, i) => client.climate(33 + i * 0.1, 36)));
    expect(waits).toEqual([]);
  });
});

describe("climate route", () => {
  it("serves the monthly climate with its source and licence", async () => {
    const { client } = fakeOpenMeteo();
    const mod = await Test.createTestingModule({ imports: [CalendarModule] })
      .overrideProvider(OpenMeteoClient)
      .useValue(client)
      .overrideProvider(NagerClient)
      .useValue({})
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const http = () => request(app.getHttpServer());
    const r = await http().get("/api/calendar/climate?lat=52.52&lon=13.40").expect(200);
    expect(r.body.months).toHaveLength(12);
    expect(r.body.source).toMatchObject({ name: "Open-Meteo", licence: "CC BY 4.0" });
    await http().get("/api/calendar/climate?lat=95&lon=0").expect(400);
    await http().get("/api/calendar/climate?lat=x&lon=0").expect(400);
    await app.close();
  });

  it("answers 503 at once when Open-Meteo's request limit is reached", async () => {
    const mod = await Test.createTestingModule({ imports: [CalendarModule] })
      .overrideProvider(OpenMeteoClient)
      .useValue({
        climate: () => Promise.reject(new OpenMeteoError("Open-Meteo request limit: Daily", 503)),
      })
      .overrideProvider(NagerClient)
      .useValue({})
      .compile();
    const app = mod.createNestApplication();
    await app.init();
    const r = await request(app.getHttpServer()).get("/api/calendar/climate?lat=35&lon=38").expect(503);
    expect(r.body.message).toBe("The climate is unavailable right now");
    await app.close();
  });
});
