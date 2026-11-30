import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useAnswer } from "../src/shell/useAnswer";

function Show({ ask, q }: { ask: (q: string) => string | Promise<string>; q: string }) {
  const answer = useAnswer(() => ask(q), "…", [ask, q]);
  return <p data-testid="a">{answer}</p>;
}

afterEach(cleanup);

describe("answers of an engine in the page or in a worker (code review P2)", () => {
  it("shows an answer given at once in the same render", () => {
    render(<Show ask={(q) => q.toUpperCase()} q="a" />);
    expect(screen.getByTestId("a").textContent).toBe("A");
  });

  it("keeps the last answer while the next is under way and drops answers that come too late", async () => {
    const gates = new Map<string, (v: string) => void>();
    const ask = (q: string) => new Promise<string>((ok) => gates.set(q, ok));
    const { rerender } = render(<Show ask={ask} q="first" />);
    expect(screen.getByTestId("a").textContent).toBe("…");
    await act(async () => gates.get("first")!("1"));
    expect(screen.getByTestId("a").textContent).toBe("1");
    rerender(<Show ask={ask} q="second" />);
    rerender(<Show ask={ask} q="third" />);
    expect(screen.getByTestId("a").textContent).toBe("1");
    await act(async () => gates.get("second")!("2"));
    expect(screen.getByTestId("a").textContent).toBe("1");
    await act(async () => gates.get("third")!("3"));
    expect(screen.getByTestId("a").textContent).toBe("3");
  });
});
