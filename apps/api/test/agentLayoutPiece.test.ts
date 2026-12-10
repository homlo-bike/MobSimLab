import { describe, expect, it } from "vitest";
import { LAYOUT_PIECE_HINT_CHARS, layoutPiece } from "../src/agents/layout.tools";

const read = (streets: number, junctions: number, pad = 0) => ({
  streets: Array.from({ length: streets }, (_, i) => ({ way: i, name: "x".repeat(pad) })),
  junctions: Array.from({ length: junctions }, (_, i) => ({ nodes: [i] })),
  driving_side: "right",
  truncated: false,
});

describe("a street read in pieces", () => {
  it("gives the streets and junctions from a position, with the totals and where the next piece starts", () => {
    const r = layoutPiece(read(120, 40), { from: 0, count: 50 });
    expect(r).toMatchObject({ streets_total: 120, junctions_total: 40, from: 0, next_from: 50 });
    expect(r.streets).toHaveLength(50);
    expect(r.junctions).toHaveLength(40);
    const last = layoutPiece(read(120, 40), { from: 100, count: 50 });
    expect(last).toMatchObject({ from: 100, next_from: null, junctions: [] });
    expect(last.streets).toHaveLength(20);
  });

  it("gives a short read whole, and says how to read a long one in pieces", () => {
    const short = read(3, 2);
    expect(layoutPiece(short, {})).toBe(short);
    const long = layoutPiece(read(400, 10, 200), {});
    expect(JSON.stringify(read(400, 10, 200)).length).toBeGreaterThan(LAYOUT_PIECE_HINT_CHARS);
    expect(long.note).toContain("from and count");
    expect(long.streets).toHaveLength(400);
  });
});
