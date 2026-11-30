import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useRailBuild = vi.fn<(...args: unknown[]) => { build: null; error: null }>(() => ({
  build: null,
  error: null,
}));
vi.mock("../src/features/tables/railBuild", async (original) => ({
  ...(await original<typeof import("../src/features/tables/railBuild")>()),
  useRailBuild: (...args: unknown[]) => useRailBuild(...args),
}));

import { useSchematicDetails } from "../src/features/schematic/details";
import { defaultHeights } from "../src/features/tables/railBuild";
import type { SchematicNetwork } from "../src/features/schematic/lines";

describe("the schematic's railway build", () => {
  afterEach(() => vi.clearAllMocks());

  it("asks for the heights from the tables' source, so the page builds the railway once for both", () => {
    const net = { lines: [], stations: [] } as unknown as SchematicNetwork;
    renderHook(() => useSchematicDetails(net, null));
    // A railway built in the worker is shared by its height source: another one starts a second build.
    expect(useRailBuild.mock.calls[0]?.[2]).toBe(defaultHeights);
  });
});
