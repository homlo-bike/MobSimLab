import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  clockTime,
  planFindings,
  problemText,
  SimulationFindingsProvider,
  useSetSimulationFindings,
  useSimulationFindings,
} from "../src/features/capacity/simulationFindings";
import type { ReplayProblem } from "../src/features/capacity/replayFixes";
import { en } from "../src/i18n/en";

/** English text with its placeholders filled, as the app's translation gives it. */
const t = (key: string, vars: Record<string, string | number> = {}) =>
  (en as Record<string, string>)[key]!.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));

const problem = (over: Partial<ReplayProblem>): ReplayProblem => ({
  kind: "tooFast",
  vehicle: "Line 2 3",
  t: 8 * 3600 + 61,
  at: [36.3, 33.5],
  fixed: true,
  detail: "",
  ...over,
});

describe("simulation findings for the plan", () => {
  it("writes a time of day as hh:mm:ss", () => {
    expect(clockTime(8 * 3600 + 61)).toBe("08:01:01");
    expect(clockTime(-5)).toBe("00:00:00");
  });

  it("names the vehicle and the time", () => {
    expect(problemText(problem({}), t)).toBe("Line 2 3 goes faster than it can at 08:01:01.");
  });

  it("gives a line its own findings, and a kind of line all of its kind", () => {
    const problems = [
      problem({ plan: ["street:a"] }),
      problem({ kind: "collision", vehicle: "M 1 + M 2", plan: ["rail:m"], fixed: false, at: null }),
      problem({ plan: ["street:b"] }),
      problem({ plan: undefined }),
    ];
    const a = planFindings(problems, "street:a", t);
    expect(a).toEqual([
      {
        text: "Line 2 3 goes faster than it can at 08:01:01.",
        detail: "Replay on the map · Fixed in the replay.",
        at: [36.3, 33.5],
      },
    ]);
    const rail = planFindings(problems, "rail:", t);
    expect(rail).toHaveLength(1);
    expect(rail[0]!.detail).toBe("Replay on the map · Not fixed: the replay still shows it.");
    expect(rail[0]!.at).toBeNull();
    expect(planFindings(problems, "street:", t)).toHaveLength(2);
    expect(planFindings(problems, "street:c", t)).toEqual([]);
  });

  it("keeps the last replay's findings for the whole project, and has none outside it", () => {
    let set: ((p: readonly ReplayProblem[]) => void) | null = null;
    function Setter() {
      set = useSetSimulationFindings();
      return null;
    }
    function Count() {
      return <span>{`found ${useSimulationFindings().length}`}</span>;
    }
    render(
      <SimulationFindingsProvider>
        <Setter />
        <Count />
      </SimulationFindingsProvider>,
    );
    expect(screen.getByText("found 0")).toBeTruthy();
    act(() => set!([problem({}), problem({})]));
    expect(screen.getByText("found 2")).toBeTruthy();
    // A new replay replaces them.
    act(() => set!([problem({})]));
    expect(screen.getByText("found 1")).toBeTruthy();
    // Outside a provider: none, and setting does nothing.
    let outside: ((p: readonly ReplayProblem[]) => void) | null = null;
    function Outside() {
      outside = useSetSimulationFindings();
      return <span>{`outside ${useSimulationFindings().length}`}</span>;
    }
    render(<Outside />);
    expect(() => outside!([problem({})])).not.toThrow();
    expect(screen.getByText("outside 0")).toBeTruthy();
  });
});
