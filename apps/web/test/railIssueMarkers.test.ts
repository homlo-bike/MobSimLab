import { describe, expect, it } from "vitest";
import { issuesToGeoJson } from "../src/features/railways/mapLayers";
import type { IssueView } from "../src/features/railways/types";

const issue = (over: Partial<IssueView>): IssueView => ({
  severity: "info",
  text: "",
  at: [36.1, 33.8],
  ref_id: 1370,
  ...over,
});

describe("finding markers on the railway map", () => {
  it("keeps a marker for each tight curve counted in its track's grouped error", () => {
    const fc = issuesToGeoJson([
      issue({ severity: "error", text: "112 curves of this track are below the 600 m minimum" }),
      issue({ grouped: true, at: [36.11, 33.81] }),
      issue({ accepted: "slow line", at: [36.12, 33.82] }),
      issue({ severity: "info", at: [36.13, 33.83] }),
    ]);
    expect(fc.features.map((f) => [f.properties?.severity, f.properties?.n])).toEqual([
      ["error", 0],
      ["error", 1],
    ]);
  });
});
