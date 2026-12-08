/**
 * Purpose: the default name of a new line, "Line n" from its place in the list on, the first one no other line
 * has (Webtop retest: a new line was called "Line 2" next to a Line 2 already there).
 * Inputs: the name for a number, the number to start from, the other lines' names.
 */
export function freeLineName(name: (n: number) => string, from: number, taken: readonly string[]): string {
  const used = new Set(taken.map((x) => x.trim().toLowerCase()));
  for (let n = from; n < from + 10_000; n++) {
    const x = name(n);
    if (!used.has(x.trim().toLowerCase())) return x;
  }
  return name(from);
}
