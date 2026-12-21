/**
 * The design rules the Checks panel tests: each finding of a rule names its guideline, the project turns a rule off
 * or chooses how its findings show (Project preferences → Design rules → Checks), and the page shows only the rules
 * of the modes the project uses.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSAGES_EN } from "../src/i18n/messages";
import { designChecks } from "../src/server/designChecks";
import { applyCheckSettings, type CheckGroup } from "../src/shell/checks";
import { RAIL_MODES } from "../src/features/railways/modes";
import {
  CHECK_RULES,
  checkSettingsFrom,
  ruledSeverity,
  ruleOfMessage,
  rulesForModes,
  withCheckSetting,
} from "../src/workspace/checkRules";
import { CustomRulesSection, DesignRulesSection } from "../src/workspace/DesignRules";
import { type PreferencesDoc, ruleRange } from "../src/workspace/preferences";
import type { Network } from "../src/features/railways/types";
import type { StreetLinesDoc } from "../src/features/street-lines/saved";
import { spacingGuidance } from "../src/features/walk/model";
import { SPACING_PREF, spacingFindings, spacingRange } from "../src/features/walk/spacingChecks";
import { transferFindings } from "../src/features/walk/transferChecks";
import { platformWidthFindings } from "../src/features/railways/platformWidth";
import { stopBuildFindings } from "../src/features/street-lines/stopBuildChecks";
import { StopBuildChecks } from "../src/features/street-lines/StopBuildChecks";
import { ChecksProvider } from "../src/shell/checks";
import { MessageConsole, MessageConsoleProvider } from "../src/shell/messageConsole";
import { brtFindings } from "../src/features/street-lines/brtChecks";
import {
  type CustomRule,
  customFindings,
  customRulesFrom,
  withCustomRules,
} from "../src/workspace/customRules";

afterEach(cleanup);

const ENGINE_MESSAGES = JSON.parse(
  readFileSync(resolve(__dirname, "../../../crates/engine-msg/messages/en.json"), "utf-8"),
) as Record<string, string>;

describe("check rules library", () => {
  it("has a label, a citation and known findings for every rule", () => {
    expect(CHECK_RULES.length).toBeGreaterThan(0);
    for (const r of CHECK_RULES) {
      expect(MESSAGES_EN[`checkRule.${r.id}` as keyof typeof MESSAGES_EN]).toBeTruthy();
      expect(r.cite).toBeTruthy();
      expect(r.sources.length).toBeGreaterThan(0);
      for (const m of r.messages) {
        if (!m.startsWith("web.")) expect(ENGINE_MESSAGES[m], m).toBeTruthy();
        expect(ruleOfMessage(m)).toBe(r.id);
      }
    }
  });

  it("knows which rule a finding belongs to, and leaves other findings alone", () => {
    expect(ruleOfMessage("rail.alignment.radius_below_minimum")).toBe("curve_radius");
    expect(ruleOfMessage("street.line.mixed_traffic")).toBe("dedicated_lanes");
    expect(ruleOfMessage("web.swept_path")).toBe("swept_path");
    // A track that leads nowhere is not a guideline: it cannot be turned off.
    expect(ruleOfMessage("rail.track.open_end")).toBeUndefined();
    expect(ruleOfMessage(undefined)).toBeUndefined();
  });

  it("shows only the rules of the project's modes", () => {
    const bus = rulesForModes(["bus"]).map((r) => r.id);
    expect(bus).toContain("dedicated_lanes");
    expect(bus).not.toContain("curve_radius");
    // intercity_rail is the library's long_distance_rail.
    const intercity = rulesForModes(["intercity_rail"]).map((r) => r.id);
    expect(intercity).toContain("curve_radius");
    expect(intercity).not.toContain("street_running");
    expect(intercity).not.toContain("dedicated_lanes");
    expect(rulesForModes([])).toEqual([]);
  });

  it("keeps each rule's setting in the preferences and goes back to as found", () => {
    let doc: PreferencesDoc = withCheckSetting<PreferencesDoc>(null, "gradient", "off");
    doc = withCheckSetting(doc, "curve_radius", "info");
    expect(checkSettingsFrom(doc)).toEqual({ gradient: "off", curve_radius: "info" });
    doc = withCheckSetting(doc, "gradient", null);
    doc = withCheckSetting(doc, "curve_radius", null);
    expect(doc.checks).toBeUndefined();
    // Unknown rules and settings from an old or edited file are left out.
    expect(checkSettingsFrom({ checks: { nope: "off", gradient: "loud" } })).toEqual({});
  });
});

describe("check settings in the Checks panel", () => {
  const group: CheckGroup = {
    source: "rail",
    label: "Railway",
    live: true,
    items: [
      { severity: "error", text: "radius below minimum", rule: "curve_radius" },
      { severity: "warning", text: "too steep", rule: "gradient" },
      { severity: "info", text: "accepted: too steep", rule: "gradient", accepted: true },
      { severity: "info", text: "corridor note", rule: "brt_corridor" },
      { severity: "error", text: "track leads nowhere" },
    ],
  };

  it("leaves the findings as found without settings", () => {
    expect(applyCheckSettings([group], {})).toEqual([group]);
    expect(applyCheckSettings([group], undefined)).toEqual([group]);
  });

  it("hides a rule turned off and shows errors and warnings as the project chose", () => {
    const [g] = applyCheckSettings([group], {
      curve_radius: "off",
      gradient: "error",
      brt_corridor: "error",
    });
    expect(g!.items.map((i) => [i.text, i.severity])).toEqual([
      ["too steep", "error"],
      // A finding accepted with a reason stays information.
      ["accepted: too steep", "info"],
      // A note of a rule set to Error shows as an error.
      ["corridor note", "error"],
      // Not a design rule: always shown as found.
      ["track leads nowhere", "error"],
    ]);
    expect(ruledSeverity("gradient", "warning", { gradient: "info" })).toBe("info");
    expect(ruledSeverity(undefined, "warning", { gradient: "off" })).toBe("warning");
    expect(ruledSeverity("gradient", "info", { gradient: "warning" })).toBe("warning");
    expect(ruledSeverity("gradient", "info", { gradient: "warning" }, true)).toBe("info");
  });
});

describe("Design rules page", () => {
  it("shows a bus project its street rules and no rail modes", () => {
    render(
      <DesignRulesSection projectModes={["bus"]} preferences={null} editable onPreferences={() => {}} />,
    );
    expect(screen.getByLabelText("Buses in road traffic")).toBeTruthy();
    expect(screen.queryByLabelText("Curve radius")).toBeNull();
    expect(screen.queryByLabelText("Rail mode")).toBeNull();
    expect(screen.getByText(/uses no rail mode/)).toBeTruthy();
  });

  it("lists only the rail modes the project uses", () => {
    render(
      <DesignRulesSection
        projectModes={["tram", "intercity_rail"]}
        preferences={null}
        editable
        onPreferences={() => {}}
      />,
    );
    const options = [...(screen.getByLabelText("Rail mode") as HTMLSelectElement).options].map(
      (o) => o.value,
    );
    expect(options).toEqual(
      RAIL_MODES.map((m) => m.id).filter((m) => m === "tram" || m === "long_distance_rail"),
    );
    expect(screen.getByLabelText("Trams in road traffic")).toBeTruthy();
  });

  it("turns a rule off and back to as found", () => {
    let doc: PreferencesDoc | null = null;
    const onPreferences = vi.fn((d: PreferencesDoc) => (doc = d));
    const view = () => (
      <DesignRulesSection projectModes={["tram"]} preferences={doc} editable onPreferences={onPreferences} />
    );
    const { rerender } = render(view());
    const field = screen.getByLabelText("Curve radius") as HTMLSelectElement;
    expect(field.value).toBe("found");
    fireEvent.change(field, { target: { value: "off" } });
    expect(checkSettingsFrom(doc)).toEqual({ curve_radius: "off" });
    rerender(view());
    fireEvent.change(screen.getByLabelText("Curve radius"), { target: { value: "found" } });
    expect(doc!.checks).toBeUndefined();
  });

  it("shows the settings but does not let a viewer change them", () => {
    render(
      <DesignRulesSection
        projectModes={["tram"]}
        preferences={null}
        editable={false}
        onPreferences={() => {}}
      />,
    );
    expect((screen.getByLabelText("Curve radius") as HTMLSelectElement).disabled).toBe(true);
  });
});

describe("stop spacing", () => {
  const station = (id: number, x: number) => ({ id, name: `S${id}`, x, y: 0 });
  const railway = {
    mode: "tram",
    stations: [station(1, 0), station(2, 100), station(3, 600), station(4, 3000)],
    lines: [{ id: "T1", name: "T1", stations: [1, 2, 3, 4] }],
  } as unknown as Network;

  it("uses the project's range where it set one, else the library's", () => {
    const lib = spacingGuidance("bus")!;
    expect(spacingRange("bus", undefined)).toEqual([lib[0], lib[2]]);
    expect(spacingRange("bus", { [`${SPACING_PREF.min}.bus`]: 150 })).toEqual([150, lib[2]]);
    expect(spacingRange("nope", undefined)).toBeNull();
  });

  it("flags stops closer or further apart than the mode's range, a warning when far outside", () => {
    const [min, max] = spacingRange("tram", undefined)!;
    const found = spacingFindings(null, railway, undefined);
    // 100 m is below half the tram's shortest spacing; 500 m is inside; 2,400 m is far above the longest.
    expect(found.map((f) => [f.from, f.to, f.flag, f.far])).toEqual([
      ["S1", "S2", "short", 100 < min / 2],
      ["S3", "S4", "long", 2400 > max * 2],
    ]);
    // A project that accepts 2.5 km between tram stops sees no long gap.
    expect(
      spacingFindings(null, railway, { [`${SPACING_PREF.max}.tram`]: 2500 }).filter((f) => f.flag === "long"),
    ).toEqual([]);
  });

  it("measures street lines along their legs, past via points", () => {
    const point = (id: number, kind: string, name: string) => ({ id, seq: id, kind, name, lonlat: [0, 0] });
    const doc = {
      lines: [
        {
          name: "B1",
          profile: { mode: "bus" },
          view: {
            points: [
              point(1, "stop", "A"),
              point(2, "via", ""),
              point(3, "stop", "B"),
              point(4, "stop", "C"),
            ],
            legs: [
              { from: 1, to: 2, length_m: 60, status: "ok" },
              { from: 2, to: 3, length_m: 60, status: "ok" },
              { from: 3, to: 4, length_m: 400, status: "ok" },
            ],
            directions: [{ direction: 0, stops: [1, 3, 4], legs: [0, 1, 2] }],
          },
        },
      ],
    } as unknown as StreetLinesDoc;
    expect(spacingFindings(doc, null, undefined).map((f) => [f.line, f.from, f.to, f.distanceM])).toEqual([
      ["B1", "A", "B", 120],
    ]);
  });

  it("lets the project set a mode's range and go back to the library's", () => {
    let doc: PreferencesDoc | null = null;
    const onPreferences = vi.fn((d: PreferencesDoc) => (doc = d));
    const view = () => (
      <DesignRulesSection projectModes={["bus"]} preferences={doc} editable onPreferences={onPreferences} />
    );
    const { rerender } = render(view());
    fireEvent.change(screen.getByLabelText("Bus: Shortest"), { target: { value: "200" } });
    expect(doc!.values[`${SPACING_PREF.min}.bus`]).toBe(200);
    rerender(view());
    fireEvent.click(screen.getByRole("button", { name: "Use the library value" }));
    expect(doc!.values[`${SPACING_PREF.min}.bus`]).toBeUndefined();
  });
});

describe("transfer walk", () => {
  const station = (id: number, x: number, y: number) => ({ id, name: `S${id}`, x, y });
  // An east-west line along y = 0 and a north-south line along x = 1000, crossing at (1000, 0).
  const railway = (nsStops: [number, number][]) =>
    ({
      mode: "tram",
      origin: [10, 50],
      stations: [
        station(1, 0, 0),
        station(2, 900, 0),
        station(3, 2000, 0),
        ...nsStops.map(([x, y], k) => station(10 + k, x, y)),
      ],
      lines: [
        { id: "EW", name: "EW", stations: [1, 2, 3] },
        { id: "NS", name: "NS", stations: nsStops.map((_, k) => 10 + k) },
      ],
    }) as unknown as Network;

  it("flags crossing lines whose nearest stops are further apart than the limit", () => {
    // NS stops 600 m north and south of the crossing: the nearest pair, S2 and S10, is far apart.
    const found = transferFindings(
      null,
      railway([
        [1000, -600],
        [1000, 600],
      ]),
      200,
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ a: "EW", b: "NS", from: "S2" });
    expect(found[0]!.distanceM).toBeGreaterThan(200);
  });

  it("finds lines hundreds of km long crossing at a slant, at once", () => {
    // Two intercity lines drawn straight between stations 300 km apart, crossing midway: the grid of their whole
    // bounding boxes was millions of cells.
    const long = {
      mode: "rail",
      origin: [36, 34],
      stations: [
        station(1, 0, 0),
        station(2, 300_000, 300_000),
        station(3, 0, 300_000),
        station(4, 300_000, 0),
      ],
      lines: [
        { id: "A", name: "A", stations: [1, 2] },
        { id: "B", name: "B", stations: [3, 4] },
      ],
    } as unknown as Network;
    const t0 = performance.now();
    const found = transferFindings(null, long, 500);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ a: "A", b: "B" });
  });

  it("leaves lines alone that have stops near the crossing, or do not cross", () => {
    // A NS stop 50 m from S2.
    expect(
      transferFindings(
        null,
        railway([
          [1000, -600],
          [950, 0],
          [1000, 600],
        ]),
        200,
      ),
    ).toEqual([]);
    // A NS line that stays north of the EW line.
    expect(
      transferFindings(
        null,
        railway([
          [1000, 300],
          [1000, 900],
        ]),
        200,
      ),
    ).toEqual([]);
  });
});

describe("platform width", () => {
  const station = (id: number, side: number, island: number, mode?: string) => ({
    id,
    name: `S${id}`,
    x: 0,
    y: 0,
    side_platforms: side,
    island_platforms: island,
    mode,
  });
  const railway = {
    mode: "tram",
    stations: [station(1, 2, 0), station(2, 0, 1), station(3, 2, 0, "metro")],
  } as unknown as Network;

  it("passes the library's widths and flags a mode's width below its minimum", () => {
    expect(platformWidthFindings(railway, {})).toEqual([]);
    const found = platformWidthFindings(railway, { "tram.side_platform_width_m": 1.5 });
    expect(found).toEqual([
      {
        mode: "tram",
        kind: "side",
        widthM: 1.5,
        minM: ruleRange("side_platform_width_m", "tram")![0],
        stations: ["S1"],
      },
    ]);
    // Metro's side platforms and tram's island platforms are only checked where the railway has them.
    expect(platformWidthFindings(railway, { "metro.island_platform_width_m": 2 })).toEqual([]);
  });
});

describe("stop length and step-free boarding", () => {
  const doc = (mode: string, points: Record<string, unknown>[]) =>
    ({
      lines: [
        {
          name: "B1",
          profile: { mode, length_m: 12 },
          points: points.map((p) => ({ lonlat: [0, 0], kind: "stop", name: "A", ...p })),
          view: { points: [] },
        },
      ],
    }) as unknown as StreetLinesDoc;

  it("skips stops whose length and kerb height are not set", () => {
    expect(stopBuildFindings(doc("bus", [{}]), undefined)).toEqual([]);
  });

  it("flags a stop shorter than its loading areas need", () => {
    const [f] = stopBuildFindings(doc("bus", [{ length_m: 20, loading_areas: 2 }]), undefined);
    expect(f).toMatchObject({ kind: "length", areas: 2, vehicleM: 12 });
    expect(f?.kind === "length" && f.needM).toBeGreaterThan(24);
    expect(stopBuildFindings(doc("bus", [{ length_m: 40, loading_areas: 2 }]), undefined)).toEqual([]);
  });

  it("asks for level boarding at BRT stops, a small step at bus stops", () => {
    // A 180 mm kerb leaves a step a bus may have, but not a BRT vehicle.
    expect(stopBuildFindings(doc("bus", [{ kerb_height_mm: 180 }]), undefined)).toEqual([]);
    expect(stopBuildFindings(doc("brt", [{ kerb_height_mm: 180 }]), undefined)).toMatchObject([
      { kind: "step", kerbMm: 180 },
    ]);
    // A kerb far above the floor is flagged too.
    expect(stopBuildFindings(doc("bus", [{ kerb_height_mm: 600 }]), undefined)[0]).toMatchObject({
      kind: "step",
    });
  });

  it("sets the stop's length from the fix under its check, except on the line open in the editor", () => {
    const onSetStop = vi.fn(() => true);
    const lines = doc("bus", [{ length_m: 20, loading_areas: 2 }]);
    const page = (openLine: number | null) => (
      <MessageConsoleProvider on kinds={undefined} agents={false}>
        <ChecksProvider>
          <StopBuildChecks streetLines={lines} values={undefined} onSetStop={onSetStop} openLine={openLine} />
          <MessageConsole />
        </ChecksProvider>
      </MessageConsoleProvider>
    );
    const { rerender } = render(page(null));
    fireEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    fireEvent.click(screen.getByRole("button", { name: /B1/ }));
    const need = stopBuildFindings(lines, undefined)[0]!;
    const m = need.kind === "length" ? Math.ceil(need.needM) : 0;
    fireEvent.click(screen.getByRole("button", { name: `Lengthen stop to ${m} m` }));
    expect(onSetStop).toHaveBeenCalledWith(0, 0, "length_m", m);
    rerender(page(0));
    expect(screen.queryByRole("button", { name: /Lengthen stop/ })).toBeNull();
  });
});

describe("BRT corridor", () => {
  const doc = (lines: Record<string, unknown>[]) =>
    ({
      lines: lines.map((l, i) => ({ name: `L${i + 1}`, points: [], view: { points: [] }, ...l })),
    }) as unknown as StreetLinesDoc;

  it("recommends a median busway and passing lanes on BRT lines only", () => {
    expect(
      brtFindings(
        doc([
          { profile: { mode: "brt" }, brt: { running: "side" } },
          { profile: { mode: "brt" }, brt: { running: "median", passing_lanes: true } },
          { profile: { mode: "bus" } },
        ]),
      ),
    ).toEqual([
      { line: "L1", issue: "side_running" },
      { line: "L1", issue: "no_passing_lanes" },
    ]);
  });
});

describe("custom rules", () => {
  const station = (id: number, x: number, length: number) => ({
    id,
    name: `S${id}`,
    x,
    y: 0,
    platform_length_m: length,
  });
  const railway = {
    mode: "tram",
    stations: [station(1, 0, 30), station(2, 300, 45), station(3, 1500, 45)],
    lines: [{ id: "T1", name: "T1", stations: [1, 2, 3] }],
  } as unknown as Network;
  const rule = (over: Partial<CustomRule>): CustomRule => ({
    id: "r1",
    name: "Own",
    measure: "stop_spacing",
    mode: "*",
    bound: "min",
    limit: 400,
    severity: "error",
    ...over,
  });

  it("keeps well-formed rules from the preferences and drops the rest", () => {
    const doc = { customRules: [rule({}), { id: "x", measure: "nonsense" }] };
    expect(customRulesFrom(doc)).toEqual([rule({})]);
    expect(withCustomRules({ values: {}, customRules: [rule({})] }, []).customRules).toBeUndefined();
  });

  it("flags the elements that break a minimum or a maximum, for the rule's mode only", () => {
    expect(customFindings([rule({})], null, railway).map((f) => [f.what.from, f.what.to])).toEqual([
      ["S1", "S2"],
    ]);
    expect(customFindings([rule({ mode: "metro" })], null, railway)).toEqual([]);
    const long = customFindings([rule({ measure: "line_length", bound: "max", limit: 1 })], null, railway);
    expect(long.map((f) => [f.what.line, f.value])).toEqual([["T1", 1.5]]);
    const short = customFindings([rule({ measure: "platform_length", limit: 40 })], null, railway);
    expect(short.map((f) => f.what.station)).toEqual(["S1"]);
  });

  it("gives agents' check_design_rules the project's own rules, as the Checks panel lists them", async () => {
    const prefs = withCustomRules({ values: {} }, [rule({ name: "Short hops" })]) as PreferencesDoc;
    const fns = {
      railwayDoc: railway,
      railway: async () => null,
      depots: async () => [],
      swept: async () => {
        throw new Error("not asked");
      },
    };
    const done = await designChecks([], prefs, { modes: ["tram"], parts: ["custom_rules"] }, fns);
    expect(done.findings).toHaveLength(1);
    expect(done.findings[0]).toMatchObject({ part: "custom_rules", severity: "error", about: "T1" });
    expect(done.findings[0]!.text).toContain("Short hops");
    expect(done.counts.error).toBe(1);
    // Asked for every part, the custom rules come too.
    const all = await designChecks([], prefs, { modes: ["tram"], parts: undefined }, fns);
    expect(all.findings.some((f) => f.part === "custom_rules")).toBe(true);
  });

  it("lets the planner add a rule in Custom rules", () => {
    const onPreferences = vi.fn();
    render(
      <CustomRulesSection
        projectModes={["tram"]}
        preferences={null}
        editable
        onPreferences={onPreferences}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: MESSAGES_EN["prefs.customAdd"] }));
    const doc = onPreferences.mock.calls[0]![0] as PreferencesDoc;
    expect(customRulesFrom(doc)).toHaveLength(1);
  });

  it("keeps a name and limit typed quickly, before the page shows the last change", () => {
    const onPreferences = vi.fn();
    const preferences = withCustomRules({ values: {} }, [rule({ name: "", limit: 0 })]);
    render(
      <CustomRulesSection
        projectModes={["tram"]}
        preferences={preferences}
        editable
        onPreferences={onPreferences}
      />,
    );
    // The page is not drawn again from the saved document between the two changes, and neither field is left.
    fireEvent.change(screen.getByLabelText(MESSAGES_EN["prefs.customName"]), {
      target: { value: "Short hops" },
    });
    fireEvent.change(screen.getByLabelText(MESSAGES_EN["prefs.customLimit"]), { target: { value: "350" } });
    const last = onPreferences.mock.calls.at(-1)![0] as PreferencesDoc;
    expect(customRulesFrom(last).map((r) => [r.name, r.limit])).toEqual([["Short hops", 350]]);
  });
});
