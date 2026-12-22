import { describe, expect, it } from "vitest";
import { translate } from "../src/i18n/i18n";
import type { MessageKey } from "../src/i18n/messages";
import { projectReport } from "../src/server/assumptionsReport";
import { preferencesChange } from "../src/server/preferencesEdit";
import {
  englishParamLabel,
  FRIDAY_SATURDAY,
  SATURDAY_SUNDAY,
  type Weekend,
  weekendMovesDayType,
} from "../src/workspace/calendar";
import { weekendParamLabel } from "../src/workspace/dayTypeLabel";

const SAT = "benefit.ridership.saturday_share";
const SUN = "benefit.ridership.sunday_share";
const SAT_EN = "Ridership: a Saturday's riders as a share of a weekday's";
const SUN_EN = "Ridership: a Sunday's riders as a share of a weekday's";
const t = (key: MessageKey, vars?: Record<string, string>) => translate("en", key, vars);
const label = (id: string, english: string, w: Weekend) => weekendParamLabel(id, english, w, "en", t);

describe("ridership shares named after the project's weekend", () => {
  it("keeps the library names on a Saturday and Sunday weekend", () => {
    expect(label(SAT, SAT_EN, SATURDAY_SUNDAY)).toBe(SAT_EN);
    expect(label(SUN, SUN_EN, SATURDAY_SUNDAY)).toBe(SUN_EN);
  });

  it("names the Sunday share after Friday on a Friday and Saturday weekend (Syria)", () => {
    expect(label(SUN, SUN_EN, FRIDAY_SATURDAY)).toBe(
      "Ridership: riders on a Friday as a share of a weekday's",
    );
    // The other weekend day is still Saturday.
    expect(label(SAT, SAT_EN, FRIDAY_SATURDAY)).toBe(SAT_EN);
  });

  it("names both shares on a Thursday and Friday weekend, and only the rest day on a one-day weekend", () => {
    const thuFri: Weekend = { rest: 5, second: 4 };
    expect(label(SUN, SUN_EN, thuFri)).toBe("Ridership: riders on a Friday as a share of a weekday's");
    expect(label(SAT, SAT_EN, thuFri)).toBe("Ridership: riders on a Thursday as a share of a weekday's");
    expect(label(SAT, SAT_EN, { rest: 5 })).toBe(SAT_EN);
    expect(weekendMovesDayType("saturday", { rest: 5 })).toBe(false);
  });

  it("leaves other parameters alone", () => {
    expect(label("benefit.ridership.days_per_year", "Days", FRIDAY_SATURDAY)).toBe("Days");
    expect(weekendMovesDayType("weekday", FRIDAY_SATURDAY)).toBe(false);
    expect(weekendMovesDayType("holiday", FRIDAY_SATURDAY)).toBe(false);
  });

  it("gives the agents' English report the same names", () => {
    expect(englishParamLabel(SUN, SUN_EN, FRIDAY_SATURDAY)).toBe(
      "Ridership: riders on a Friday as a share of a weekday's",
    );
    expect(englishParamLabel(SUN, SUN_EN, SATURDAY_SUNDAY)).toBe(SUN_EN);
    const report = projectReport({ values: {}, calendar: { weekend: { rest: 5, second: 6 } } }, ["tram"]);
    const sun = report.lines.find((l) => l.param === SUN);
    expect(sun?.label).toBe("Ridership: riders on a Friday as a share of a weekday's");
    const plain = projectReport({ values: {} }, ["tram"]);
    expect(plain.lines.find((l) => l.param === SUN)?.label).toBe(SUN_EN);
  });

  it("gives the agents' preferences reads and search the same names", () => {
    const syria = { values: {}, calendar: { weekend: { rest: 5, second: 6 } } };
    const read = preferencesChange(syria, { action: "read", keys: [SUN] });
    expect(read.params?.[0]?.label).toBe("Ridership: riders on a Friday as a share of a weekday's");
    const found = preferencesChange(syria, { action: "read", search: "friday" });
    expect(found.params?.map((p) => p.key)).toContain(SUN);
    const plain = preferencesChange({ values: {} }, { action: "read", keys: [SUN] });
    expect(plain.params?.[0]?.label).toBe(SUN_EN);
  });

  it("has the day placeholder in every language", () => {
    const files = import.meta.glob<Record<string, string>>("../src/i18n/calendar/*.ts", { eager: true });
    const found = Object.entries(files).map(([f, mod]) => {
      const msgs = (Object.values(mod).find((v) => typeof v === "object") ?? {}) as Record<string, string>;
      return [f, msgs["cal.ridershipShare"]?.includes("{day}")] as const;
    });
    expect(found.length).toBe(32);
    expect(found.filter(([, ok]) => !ok)).toEqual([]);
  });
});
