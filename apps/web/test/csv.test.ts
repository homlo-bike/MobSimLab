import { describe, expect, it } from "vitest";
import { csvText, notFormula } from "../src/workspace/csv";

describe("CSV text for spreadsheets", () => {
  it("puts an apostrophe before text a spreadsheet would run as a formula", () => {
    for (const s of ["=1+1", "+1", "@SUM(A1)", "-1+2", "-cmd|' /C calc'!A0", "\tx", "\rx", "-\n=A1", "-"])
      expect(notFormula(s), s).toBe(s === "-" ? "-" : `'${s}`);
  });

  it("keeps ordinary text and plain numbers as they are", () => {
    for (const s of ["Riverside", "-12.5", "-3", "-.5", "1e5", "-2e-3", "a=b", "", "08:00:00", "دمشق"])
      expect(notFormula(s), s).toBe(s);
  });

  it("quotes a field with a comma, quote or line break after the apostrophe", () => {
    expect(csvText('=A1,"x"')).toBe('"\'=A1,""x"""');
    expect(csvText("a\nb")).toBe('"a\nb"');
  });
});
