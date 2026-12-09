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
import { DesignRulesSection } from "../src/workspace/DesignRules";
import type { PreferencesDoc } from "../src/workspace/preferences";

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
    expect(checkSettingsFrom({ values: {}, checks: { nope: "off", gradient: "loud" } })).toEqual({});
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
      { severity: "info", text: "accepted: too steep", rule: "gradient" },
      { severity: "error", text: "track leads nowhere" },
    ],
  };

  it("leaves the findings as found without settings", () => {
    expect(applyCheckSettings([group], {})).toEqual([group]);
    expect(applyCheckSettings([group], undefined)).toEqual([group]);
  });

  it("hides a rule turned off and shows errors and warnings as the project chose", () => {
    const [g] = applyCheckSettings([group], { curve_radius: "off", gradient: "error" });
    expect(g!.items.map((i) => [i.text, i.severity])).toEqual([
      ["too steep", "error"],
      // A finding accepted with a reason stays information.
      ["accepted: too steep", "info"],
      // Not a design rule: always shown as found.
      ["track leads nowhere", "error"],
    ]);
    expect(ruledSeverity("gradient", "warning", { gradient: "info" })).toBe("info");
    expect(ruledSeverity(undefined, "warning", { gradient: "off" })).toBe("warning");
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
