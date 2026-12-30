import { describe, expect, it } from "vitest";
import { buildInThread, projectRunsBuilt } from "../src/simulation/project-runs";

/** The Create tab's plugin line tools as an agent runs them (the bundle's `pluginLineEdit`). */

type Line = {
  line: string;
  tool: string;
  name: string;
  mode: string;
  system?: string;
  vessel?: string;
  terrain?: string;
  stations?: { name: string; kind: string; elevation_m: number }[];
  sections?: { length_m: number; towers: unknown[] }[];
  piers?: { name: string; lonlat: [number, number] }[];
  calls?: { pier: number }[];
  length_m: number;
  trip_time_s: number;
  capacity_pphpd: number;
  findings: { level: string; code: string; text: string }[];
};
type Done = {
  doc: { tools: Record<string, { kit: string; doc: unknown; line: unknown; noise: unknown }> } | null;
  tools?: { tool: string; kit: string; lines?: string[]; modes: { mode: string; choices: string[] }[] }[];
  lines?: Line[];
  line?: Line;
  zone?: { estimate: Record<string, number>; findings: unknown[]; simulated_day?: { requests: number } };
  removed?: string;
  notes: string[];
};

/** Data calls: flat ground with no buildings, open sea without bridges or locks, 20 m deep. */
const data = (calls: string[]) => async (name: string, args: unknown[]) => {
  calls.push(name);
  if (name === "profiles") {
    const lines = args[0] as [number, number][][];
    return {
      spacingM: args[1],
      lines: lines.map((l) => {
        const [a, b] = [l[0]!, l[l.length - 1]!];
        const m = Math.hypot(
          (b[0] - a[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180),
          (b[1] - a[1]) * 110_540,
        );
        const n = Math.max(2, Math.ceil(m / 25) + 1);
        return {
          lengthM: m,
          samples: Array.from({ length: n }, (_, i) => ({
            distM: (m * i) / (n - 1),
            lon: a[0] + ((b[0] - a[0]) * i) / (n - 1),
            lat: a[1] + ((b[1] - a[1]) * i) / (n - 1),
            elevationM: 400,
          })),
          buildings: [],
        };
      }),
    };
  }
  if (name === "water") {
    const [w, s, e, n] = args[0] as number[];
    return {
      areas: [],
      sea: [
        [
          [w, s],
          [e, s],
          [e, n],
          [w, n],
          [w, s],
        ],
      ],
      rivers: [],
    };
  }
  if (name === "waterCrossings") return { bridges: [], locks: [] };
  if (name === "depths") return (args[0] as unknown[]).map(() => 20);
  throw new Error(`unexpected data call ${name}`);
};

const docs = (lines: Done["doc"]) => ({ "plugin-lines": lines, preferences: null, fleet: null });

describe.skipIf(!projectRunsBuilt())("the plugin line tools an agent uses", () => {
  it("lists the tools and draws a cable car over the terrain, then changes and removes it", async () => {
    const calls: string[] = [];
    const read = await buildInThread<Done>(
      "pluginLineEdit",
      [docs(null), [], { action: "read" }],
      data(calls),
    );
    expect(read.doc).toBeNull();
    const cable = read.tools!.find((t) => t.kit === "straight-spans")!;
    expect(cable.tool).toBe("cable-car");
    expect(cable.modes.find((m) => m.mode === "cable_car")!.choices).toContain("3s");

    const set = await buildInThread<Done>(
      "pluginLineEdit",
      [
        docs(null),
        [],
        {
          action: "set_cable_car",
          tool: "cable-car",
          name: "Harbour gondola",
          stations: [
            { name: "Valley", lonlat: [8.5, 47.37] },
            { name: "Middle", lonlat: [8.505, 47.372], boarding: true },
            { name: "Top", lonlat: [8.51, 47.375], elevation_m: 650 },
          ],
        },
      ],
      data(calls),
    );
    expect(calls).toContain("profiles");
    const saved = set.doc!.tools["cable-car"]!;
    expect(saved.kit).toBe("straight-spans");
    expect(saved.line).not.toBeNull();
    expect(saved.noise).not.toBeNull();
    expect(set.line!.terrain).toBe("used");
    expect(set.line!.system).toBe("mgd");
    expect(set.line!.stations!.map((s) => s.kind)).toEqual(["terminal", "intermediate", "terminal"]);
    // Heights from the terrain, except the one typed.
    expect(set.line!.stations!.map((s) => s.elevation_m)).toEqual([400, 400, 650]);
    expect(set.line!.trip_time_s).toBeGreaterThan(0);
    expect(set.line!.capacity_pphpd).toBeGreaterThan(0);

    // A second line: a station within 60 m of the first line's becomes that station.
    const second = await buildInThread<Done>(
      "pluginLineEdit",
      [
        docs(set.doc),
        [],
        {
          action: "set_cable_car",
          tool: "cable-car",
          line: "new",
          terrain: false,
          stations: [{ lonlat: [8.51, 47.3752] }, { lonlat: [8.52, 47.38] }],
        },
      ],
      data([]),
    );
    expect(Object.keys(second.doc!.tools)).toEqual(["cable-car", "cable-car-2"]);
    expect(second.line!.stations![0]!.name).toBe("Top");
    expect(second.line!.terrain).toBe("off");

    await expect(
      buildInThread(
        "pluginLineEdit",
        [docs(set.doc), [], { action: "set_cable_car", tool: "cable-car", system: "x" }],
        data([]),
      ),
    ).rejects.toThrow(/system of cable_car must be one of/);
    await expect(
      buildInThread(
        "pluginLineEdit",
        [docs(set.doc), [], { action: "set_cable_car", tool: "ferry" }],
        data([]),
      ),
    ).rejects.toThrow(/water-route kit/);

    const removed = await buildInThread<Done>(
      "pluginLineEdit",
      [docs(second.doc), [], { action: "remove", line: "cable-car" }],
      data([]),
    );
    expect(Object.keys(removed.doc!.tools)).toEqual(["cable-car-2"]);
  });

  it("draws a ferry line checked against the water and its depths", async () => {
    const calls: string[] = [];
    const set = await buildInThread<Done>(
      "pluginLineEdit",
      [
        docs(null),
        [],
        {
          action: "set_ferry",
          tool: "ferry",
          piers: [
            { name: "North", lonlat: [10.0, 54.0] },
            { name: "South", lonlat: [10.02, 53.98] },
          ],
          headway_min: 30,
        },
      ],
      data(calls),
    );
    expect(calls).toContain("water");
    expect(calls).toContain("waterCrossings");
    const saved = set.doc!.tools.ferry!;
    expect(saved.kit).toBe("water-route");
    expect(saved.line).not.toBeNull();
    expect(set.line!.calls!.map((c) => c.pier)).toEqual([0, 1]);
    expect(set.line!.vessel).toBe("monohull");
    expect(set.line!.length_m).toBeGreaterThan(2000);

    const read = await buildInThread<Done>(
      "pluginLineEdit",
      [docs(set.doc), [], { action: "read", line: "ferry" }],
      data([]),
    );
    expect(read.lines!.map((l) => l.name)).toEqual([set.line!.name]);
  });

  it("refuses a service zone while the on-demand bus plugin is turned off in this build", async () => {
    await expect(
      buildInThread<Done>(
        "pluginLineEdit",
        [
          docs(null),
          [],
          {
            action: "zone",
            tool: "on-demand-bus",
            ring: [
              [8.5, 47.36],
              [8.54, 47.36],
              [8.54, 47.39],
              [8.5, 47.39],
            ],
            requests_per_hour: 30,
            fleet: 4,
            from: "06:00",
            to: "22:00",
            simulate: true,
          },
        ],
        data([]),
      ),
    ).rejects.toThrow(/no plugin tool "on-demand-bus"/);
  });
});

describe.skipIf(!projectRunsBuilt())("the noise map an agent works out", () => {
  it("works out the map of the current design's cable car as the panel keeps it", async () => {
    const set = await buildInThread<Done>(
      "pluginLineEdit",
      [
        docs(null),
        [],
        {
          action: "set_cable_car",
          tool: "cable-car",
          terrain: false,
          stations: [{ lonlat: [8.5, 47.37] }, { lonlat: [8.51, 47.375] }],
        },
      ],
      data([]),
    );
    const calls: string[] = [];
    const noise = await buildInThread<{
      saved: string | null;
      inputs: string | null;
      summary: { level: string; design: { lden: { from_db: number } }; grid: unknown; notes: string[] };
    }>(
      "noiseMap",
      [
        {
          "plugin-lines": set.doc,
          preferences: null,
          fleet: null,
          "street-lines": null,
          railway: null,
          scenarios: null,
        },
        [],
        { level: "planned", terrain: false },
      ],
      async (name) => {
        calls.push(name);
        throw new Error(`unexpected data call ${name}`);
      },
    );
    expect(calls).toEqual([]);
    expect(noise.inputs).toMatch(/^[0-9a-f]{16}$/);
    expect(noise.summary.level).toBe("planned");
    expect(noise.summary.design.lden.from_db).toBe(55);
    expect(noise.summary.grid).not.toBeNull();
    const kept = JSON.parse(noise.saved!) as { version: number; value: { choices: { mainId: string } } };
    expect(kept.version).toBe(1);
    expect(kept.value.choices.mainId).toBe("current");

    await expect(
      buildInThread(
        "noiseMap",
        [
          { "plugin-lines": null, preferences: null, scenarios: null },
          [],
          { level: "planned", scenario: "nope" },
        ],
        async () => null,
      ),
    ).rejects.toThrow(/no scenario nope/);
  });
});

describe.skipIf(!projectRunsBuilt())("an agent's change to a plugin line in a scenario", () => {
  it("keeps the scenarios of a ferry or cable car line it changes", async () => {
    const set = (saved: Done["doc"], ask: Record<string, unknown>) =>
      buildInThread<Done>("pluginLineEdit", [docs(saved), [], ask], data([]));
    for (const ask of [
      {
        action: "set_cable_car",
        tool: "cable-car",
        terrain: false,
        stations: [{ lonlat: [8.5, 47.37] }, { lonlat: [8.51, 47.375] }],
      },
      { action: "set_ferry", tool: "ferry", piers: [{ lonlat: [8.55, 47.33] }, { lonlat: [8.56, 47.34] }] },
    ]) {
      const first = await set(null, ask);
      const [key, line] = Object.entries(first.doc!.tools)[0]!;
      const staged = { tools: { [key]: { ...line, scenarios: ["stage-2"] } } };
      const changed = await set(staged, { action: ask.action, tool: ask.tool, name: "Renamed" });
      expect(changed.doc!.tools[key]).toMatchObject({ scenarios: ["stage-2"] });
    }
  });
});
