/**
 * The appraisal worked out away from the page (features/appraisal/away.ts): the same numbers after the trip to the
 * engine and back, the last result kept while a new one is under way, and only the latest of a run of changes sent.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let answer: ((text: string) => void)[] = [];
vi.mock("../src/shell/awayCalls", async (original) => ({
  ...(await original<typeof import("../src/shell/awayCalls")>()),
  canRunAway: () => true,
}));
// The engine: each call waits until the test answers it; `fail` makes the next answers fail instead.
let fail = 0;
vi.mock("../src/shell/serverWorker", () => ({
  startEngine: () => {
    const w = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      onerror: null as ((e: ErrorEvent) => void) | null,
      postMessage(m: { id: number; method: string; args: string[] }) {
        calls.push(m.method);
        answer.push(() =>
          w.onmessage?.({
            data:
              fail > 0 && fail-- ? { id: m.id, error: "lost" } : { id: m.id, out: appraiseCall(m.args[0]!) },
          } as MessageEvent),
        );
      },
      terminate() {},
    };
    return w;
  },
}));

import { useAppraisal } from "../src/features/appraisal/away";
import { appraiseCall, fromWire, toWire } from "../src/features/appraisal/wire";
import { type AppraisalInput, type AppraisalLine, appraise } from "../src/features/appraisal/model";

afterEach(() => {
  calls.length = 0;
  answer = [];
  fail = 0;
});

const flat = (v: number): [number, number, number] => [v, v, v];
const line = (id: string, civil: number): AppraisalLine => ({
  id,
  name: id,
  mode: "tram",
  color: "#c00",
  shown: true,
  spending: { civil: flat(civil), systems: flat(200), vehicles: flat(0), operating: flat(10) },
  annual: flat(1_000_000),
  gdp: flat(0),
  userDay: 300,
  carKmDay: 0,
  days: 300,
  growth: 0,
});
const input = (civil: number): AppraisalInput => ({
  lines: [line("rail:a", civil)],
  fares: null,
  prefs: {},
  perIntl: 1,
  income: "UMC",
});

describe("the trip to the engine", () => {
  it("keeps the numbers JSON has no words for", () => {
    const back = fromWire<{ a: number; b: number; c: number[]; d: null }>(
      toWire({ a: NaN, b: -Infinity, c: [1, Infinity], d: null }),
    );
    expect(back.a).toBeNaN();
    expect(back.b).toBe(-Infinity);
    expect(back.c).toEqual([1, Infinity]);
    expect(back.d).toBeNull();
  });

  it("gives the same appraisal as worked out on the page", () => {
    const i = input(800);
    expect(fromWire(appraiseCall(toWire({ input: i, draws: 40 })))).toEqual(appraise(i, 40));
  });
});

describe("the page's hook", () => {
  it("keeps the last appraisal while a new one is worked out, and sends only the latest change", async () => {
    const { result, rerender } = renderHook(({ i }) => useAppraisal(i, 20), {
      initialProps: { i: input(800) as AppraisalInput | null },
    });
    expect(result.current.result).toBeNull();
    expect(result.current.busy).toBe(true);
    await act(async () => answer.shift()!(""));
    await waitFor(() => expect(result.current.busy).toBe(false));
    const first = result.current.result!;
    expect(first.rows.length).toBeGreaterThan(0);
    // Two changes while the next one works: the first answer is kept meanwhile, and only the latest is sent.
    rerender({ i: input(900) });
    rerender({ i: input(1000) });
    expect(calls.length).toBe(2);
    expect(result.current.result).toBe(first);
    expect(result.current.busy).toBe(true);
    await act(async () => answer.shift()!(""));
    await waitFor(() => expect(calls.length).toBe(3));
    await act(async () => answer.shift()!(""));
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.result!.rows[0]!.central.capital).toBeCloseTo(
      appraise(input(1000), 20).rows[0]!.central.capital,
      6,
    );
    // The result comes with the input it was made for.
    expect(result.current.input!.lines[0]!.spending.civil[1]).toBe(1000);
  });

  it("tries a failed call once more, then says why", async () => {
    fail = 1;
    const first = input(800);
    const { result } = renderHook(() => useAppraisal(first, 20));
    await act(async () => answer.shift()!(""));
    await waitFor(() => expect(calls.length).toBe(2));
    await act(async () => answer.shift()!(""));
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.result).not.toBeNull();
    expect(result.current.failed).toBeNull();
    fail = 2;
    const second = input(900);
    const again = renderHook(() => useAppraisal(second, 20));
    await act(async () => answer.shift()!(""));
    await waitFor(() => expect(answer.length).toBe(1));
    await act(async () => answer.shift()!(""));
    await waitFor(() => expect(again.result.current.busy).toBe(false));
    expect(again.result.current.result).toBeNull();
    expect(String(again.result.current.failed)).toMatch(/lost/);
  });
});
