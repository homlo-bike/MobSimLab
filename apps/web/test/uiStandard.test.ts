/**
 * Checks the UI and text standard (docs/ui-standard.md) on the English text and on the icon buttons:
 * labels are 1 to 3 key words, text blocks two sentences at most, and every icon button has a label
 * that the shared hover label shows (no `title`, which would show the browser's own tooltip at once).
 *
 * Breaches from before the standard are listed in ui-standard-baseline.json. A new breach fails, and so does a
 * listed entry that no longer breaks the rules, so the list only shrinks. To rewrite the list after a fix, run
 * `UPDATE_UI_BASELINE=1 pnpm --filter @mobsimlab/web exec vitest run test/uiStandard.test.ts`.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en";

const SRC = resolve(__dirname, "../src");
const BASELINE_FILE = resolve(__dirname, "ui-standard-baseline.json");
const MAX_LABEL_WORDS = 3;
const MAX_SENTENCES = 2;

interface Baseline {
  longLabels: string[];
  longTexts: string[];
  unlabelledIconButtons: string[];
}

/** Words of a text, with each {placeholder} counted as one word and separators such as · or → left out. */
export function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}{]/u.test(w));
}

/** Key words of a label: its words without the {placeholders}, which stand for values (a name, a time, a count). */
export function keyWordsOf(text: string): string[] {
  return wordsOf(text).filter((w) => !/^\{[^}]+\}[^\p{L}\p{N}]*$/u.test(w));
}

/** Sentences of a text: split after . ! or ? followed by a space and a capital letter, a digit or a placeholder. */
export function sentencesOf(text: string): string[] {
  return text
    .trim()
    .split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}{])/u)
    .filter((s) => wordsOf(s).length > 0);
}

/** A text block ends like a sentence; anything else is a label (a button, option, tab, header or title). */
export function isTextBlock(text: string): boolean {
  return /[.!?:)]["”’]?$/.test(text.trim());
}

/** Message keys whose English text breaks the rules, sorted. */
function textBreaches(): { longLabels: string[]; longTexts: string[] } {
  const longLabels: string[] = [];
  const longTexts: string[] = [];
  for (const [key, value] of Object.entries(en as Record<string, unknown>)) {
    if (typeof value !== "string" || value.trim() === "") continue;
    if (isTextBlock(value)) {
      if (sentencesOf(value).length > MAX_SENTENCES) longTexts.push(key);
    } else if (keyWordsOf(value).length > MAX_LABEL_WORDS) {
      longLabels.push(key);
    }
  }
  return { longLabels: longLabels.sort(), longTexts: longTexts.sort() };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "wasm" ? [] : sourceFiles(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}

/** The JSX opening tag that holds position `at`, from its `<` to its `>`, skipping braces and quotes. */
export function openingTagAt(source: string, at: number): string | null {
  const start = source.lastIndexOf("<", at);
  if (start < 0 || !/[A-Za-z]/.test(source[start + 1] ?? "")) return null;
  let depth = 0;
  let quote: string | null = null;
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === quote && source[i - 1] !== "\\") quote = null;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return i >= at ? source.slice(start, i + 1) : null;
  }
  return null;
}

/** Icon buttons (`icon-btn`) with no aria-label or aria-labelledby, or with a `title`, as `file:line`, sorted. */
function unlabelledIconButtons(): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/\bicon-btn\b/g)) {
      const tag = openingTagAt(source, match.index);
      if (!tag || (/\baria-label(ledby)?=/.test(tag) && !/\stitle=/.test(tag))) continue;
      const line = source.slice(0, match.index).split("\n").length;
      found.push(`${relative(SRC, file)}:${line}`);
    }
  }
  return found.sort();
}

const current: Baseline = { ...textBreaches(), unlabelledIconButtons: unlabelledIconButtons() };

if (process.env.UPDATE_UI_BASELINE) writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);

const baseline = JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as Baseline;

describe("UI and text standard", () => {
  it.each(["longLabels", "longTexts", "unlabelledIconButtons"] as const)("adds no new %s", (field) => {
    const allowed = new Set(baseline[field]);
    expect(current[field].filter((k) => !allowed.has(k))).toEqual([]);
  });

  it.each(["longLabels", "longTexts", "unlabelledIconButtons"] as const)(
    "lists in the baseline only %s that still break the rules",
    (field) => {
      const now = new Set(current[field]);
      expect(baseline[field].filter((k) => !now.has(k))).toEqual([]);
    },
  );

  it("tells labels, text blocks and sentences apart", () => {
    expect(isTextBlock("Show on the map")).toBe(false);
    expect(isTextBlock("Nothing to improve.")).toBe(true);
    expect(wordsOf("{line} · {n} trips")).toEqual(["{line}", "{n}", "trips"]);
    expect(keyWordsOf("{by} · {time} · {count} new")).toEqual(["new"]);
    expect(keyWordsOf("{line}: {n} trips left")).toEqual(["trips", "left"]);
    expect(sentencesOf("Run it at 2.5 km/h. Then stop. {n} left.")).toHaveLength(3);
    expect(sentencesOf("Use e.g. a tram.")).toHaveLength(1);
  });
});
