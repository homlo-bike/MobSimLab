import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataLimitsAdmin, type DataLimit } from "../src/admin/DataLimitsAdmin";

const limit = (key: string, value: number, serverDefault: number, overridden: boolean): DataLimit => ({
  key,
  unit: key.endsWith("Km2") ? "km2" : "MB",
  value,
  serverDefault,
  env: "MOBSIMLAB_X",
  overridden,
  min: 1,
  max: 1_000_000,
});

/** Purpose: stub the data limits API; a PUT answers the limits with the change applied. */
function stubApi() {
  let limits = [limit("osmMaxAreaKm2", 250_000, 250_000, false), limit("areaMaxMb", 8_000, 5_000, true)];
  const puts: Record<string, number | null>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const change = JSON.parse(String(init.body)) as Record<string, number | null>;
        puts.push(change);
        limits = limits.map((l) =>
          l.key in change
            ? change[l.key] === null
              ? { ...l, value: l.serverDefault, overridden: false }
              : { ...l, value: change[l.key]!, overridden: true }
            : l,
        );
      }
      return new Response(JSON.stringify({ limits }), { headers: { "Content-Type": "application/json" } });
    }),
  );
  return puts;
}

const run = async (f: () => Promise<unknown>) => {
  await f();
};

describe("Administration → Data limits", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows each limit, saves only what changed, and puts a server default back", async () => {
    const puts = stubApi();
    render(<DataLimitsAdmin csrfToken="t" run={run} />);
    const osm = await screen.findByLabelText("OSM import area");
    const area = screen.getByLabelText("Project area data");
    expect((osm as HTMLInputElement).value).toBe("");
    expect((area as HTMLInputElement).value).toBe("8000");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(osm, { target: { value: "500000" } });
    fireEvent.change(area, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toEqual([{ osmMaxAreaKm2: 500_000, areaMaxMb: null }]));
    await waitFor(() => expect((osm as HTMLInputElement).value).toBe("500000"));
    expect((area as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("status").textContent).toContain("✓");
  });
});
