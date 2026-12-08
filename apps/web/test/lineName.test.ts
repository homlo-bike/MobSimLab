import { describe, expect, it } from "vitest";
import { freeLineName } from "../src/features/street-lines/lineName";

describe("default name of a new street line", () => {
  const name = (n: number) => `Line ${n}`;
  it("is Line n from the line's place in the list", () => {
    expect(freeLineName(name, 3, ["Line 1", "Line 2"])).toBe("Line 3");
  });
  it("skips a name another line already has (Webtop retest: a second Line 2)", () => {
    expect(freeLineName(name, 2, ["Line 2"])).toBe("Line 3");
    expect(freeLineName(name, 2, ["line 2 ", "Line 3"])).toBe("Line 4");
  });
});
