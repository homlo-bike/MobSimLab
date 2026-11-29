import { describe, expect, it, vi } from "vitest";
import { DtmError, type DtmRecord, figures, IomDtmClient } from "../src/displacement/iom-dtm.client";

// A made-up key with little variety, so secret scanners do not take it for a real one.
const KEY = `test${"0".repeat(24)}abcd`;

function answer(body: string, init: ResponseInit = { status: 200 }) {
  return vi.fn(async (...args: [string | URL | Request, RequestInit?]) => {
    void args;
    return new Response(body, init);
  });
}

const row = (over: Partial<DtmRecord>): DtmRecord => ({
  operation: "Displacement due to conflict",
  admin0Name: "Lebanon",
  admin0Pcode: "LBN",
  admin1Name: "Mount Lebanon",
  admin1Pcode: "LB3",
  admin2Name: "Kesrwane",
  admin2Pcode: "LB35",
  numPresentIdpInd: 100,
  reportingDate: "2026-10-31T00:00:00",
  roundNumber: 119,
  displacementReason: "Conflict",
  numberMales: 40,
  numberFemales: 60,
  assessmentType: "BA",
  ...over,
});

describe("IOM DTM client", () => {
  it("asks for one country's admin 2 rows with the key in a header, never in the address", async () => {
    const fetchImpl = answer(JSON.stringify({ result: [row({})], isSuccess: true, errorMessages: [] }));
    const client = new IomDtmClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const rows = await client.displacement(KEY, { level: 2, country: "LBN", from: "2026-10-01" });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://dtmapi.iom.int/v3/displacement/admin2?Admin0Pcode=LBN&FromReportingDate=2026-10-01",
    );
    expect(String(url)).not.toContain(KEY);
    expect((init!.headers as Record<string, string>)["Ocp-Apim-Subscription-Key"]).toBe(KEY);
    expect(rows).toHaveLength(1);
  });

  it("takes IOM's 'nothing found' as no rows, and other refusals as errors", async () => {
    const none = answer(
      JSON.stringify({ result: [], isSuccess: false, errorMessages: ["No Country Code found matching your query."] }),
    );
    expect(
      await new IomDtmClient({ fetchImpl: none as unknown as typeof fetch }).displacement(KEY, {
        level: 0,
        country: "SYR",
      }),
    ).toEqual([]);
    const bad = answer(
      JSON.stringify({
        result: [],
        isSuccess: false,
        errorMessages: ["Kindly provide From Reporting Date in yyyy-MM-DD format."],
      }),
    );
    const e = await new IomDtmClient({ fetchImpl: bad as unknown as typeof fetch })
      .displacement(KEY, { level: 0, country: "LBN", from: "x" })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DtmError);
    expect((e as DtmError).status).toBe(400);
  });

  it("answers 502 when IOM refuses the key or fails, 504 on timeout, and never names the key", async () => {
    const fail = async (fetchImpl: unknown) =>
      (await new IomDtmClient({ fetchImpl: fetchImpl as typeof fetch })
        .countries(KEY)
        .catch((x: unknown) => x)) as DtmError;
    const refused = await fail(answer('{"statusCode":401}', { status: 401 }));
    expect(refused.status).toBe(502);
    expect(refused.message).toMatch(/refused the API key/);
    expect(refused.message).not.toContain(KEY);
    expect((await fail(answer("", { status: 500 }))).status).toBe(502);
    expect((await fail(answer("<html>", { status: 200 }))).status).toBe(502);
    const timeout = vi.fn(async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    });
    expect((await fail(timeout)).status).toBe(504);
  });

  it("refuses answers larger than the limit", async () => {
    const big = answer(JSON.stringify({ result: [row({})], isSuccess: true }));
    const e = await new IomDtmClient({ fetchImpl: big as unknown as typeof fetch, maxBytes: 10 })
      .countries(KEY)
      .catch((x: unknown) => x);
    expect((e as DtmError).status).toBe(502);
  });

  it("reads the country and operation lists", async () => {
    const lists = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("country-list")
        ? Response.json({ result: [{ admin0Name: "Lebanon", admin0Pcode: "LBN" }], isSuccess: true })
        : Response.json({
            result: [
              {
                operation: "Displacement due to conflict",
                operationStatus: "Active",
                admin0Name: "Lebanon",
                admin0Pcode: "LBN",
              },
            ],
            isSuccess: true,
          }),
    );
    const client = new IomDtmClient({ fetchImpl: lists as unknown as typeof fetch });
    expect(await client.countries(KEY)).toEqual([{ pcode: "LBN", name: "Lebanon" }]);
    expect(await client.operations(KEY)).toEqual([
      { name: "Displacement due to conflict", active: true, countryPcode: "LBN", countryName: "Lebanon" },
    ]);
  });
});

describe("IOM DTM figures", () => {
  it("sums an area's IDPs over the areas they came from, per date and round, newest first", () => {
    const out = figures(
      [
        row({ numPresentIdpInd: 117, numberMales: 55, numberFemales: 62 }),
        row({ numPresentIdpInd: 108, numberMales: 51, numberFemales: 57, displacementReason: "Conflict" }),
        row({ admin2Pcode: "LB31", admin2Name: "Baabda", numPresentIdpInd: 5, numberMales: null }),
        row({ reportingDate: "2026-09-30T00:00:00", roundNumber: 118, numPresentIdpInd: 300 }),
      ],
      2,
    );
    expect(out.map((f) => [f.pcode, f.reportingDate, f.round, f.idps, f.males, f.females])).toEqual([
      ["LB31", "2026-10-31", 119, 5, null, 60],
      ["LB35", "2026-10-31", 119, 225, 106, 119],
      ["LB35", "2026-09-30", 118, 300, 40, 60],
    ]);
    expect(out[1]).toMatchObject({ name: "Kesrwane", admin1Pcode: "LB3", reasons: ["Conflict"] });
  });

  it("names the area at the level asked for", () => {
    const out = figures([row({}), row({ admin2Pcode: "LB31" })], 1);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ pcode: "LB3", name: "Mount Lebanon", idps: 200 });
    expect(figures([row({ displacementReason: "No reason for displacement reported" })], 0)[0]).toMatchObject({
      pcode: "LBN",
      admin1Pcode: null,
      reasons: [],
    });
  });
});
