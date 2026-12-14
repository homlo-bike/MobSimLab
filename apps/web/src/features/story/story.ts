import type { Map as MapLibreMap } from "maplibre-gl";
import type { LayerStack } from "../../map/layerStack";

/**
 * The story map (#290): chapters that present the project one after the other. Each chapter has a title, a
 * text, the map view it moves to and the map layer list it shows (as the Map layers panel keeps it). Saved with
 * the project (drawing kind `story`) for all its members and in its `.mslab` file, so the static viewer shows it.
 */

/** Where the map looks in a chapter. */
export interface ChapterView {
  /** [lon, lat] of the centre. */
  center: [number, number];
  zoom: number;
  /** Degrees from north, clockwise. */
  bearing: number;
  /** Degrees from looking straight down. */
  pitch: number;
}

export interface Chapter {
  id: string;
  title: string;
  /** Plain text; blank lines start a new paragraph. */
  text: string;
  /** Where the map goes when the chapter opens; absent, the map stays where it is. */
  view?: ChapterView;
  /** The map layer list the chapter shows. */
  layers: LayerStack;
}

/** The project's `story` drawing. */
export interface StoryDoc {
  chapters: Chapter[];
}

/** Limits of the API's outline (apps/api/src/projects/drawings.ts). */
export const MAX_CHAPTERS = 100;
export const MAX_TITLE = 200;
export const MAX_TEXT = 5000;

/** Purpose: a new chapter id, unique within the project. */
export function newChapterId(): string {
  return `ch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Purpose: the map's view now, rounded and within the API's limits. */
export function viewOf(
  map: Pick<MapLibreMap, "getCenter" | "getZoom" | "getBearing" | "getPitch">,
): ChapterView {
  const c = map.getCenter();
  return {
    center: [round(clamp(c.lng, -180, 180), 6), round(clamp(c.lat, -90, 90), 6)],
    zoom: round(clamp(map.getZoom(), 0, 24), 2),
    bearing: round(clamp(map.getBearing(), -360, 360), 1),
    pitch: round(clamp(map.getPitch(), 0, 85), 1),
  };
}

/** Purpose: a new chapter showing the map as it is now, with the layer list shown now. */
export function chapterFrom(view: ChapterView, layers: LayerStack, title: string): Chapter {
  return {
    id: newChapterId(),
    title: title.slice(0, MAX_TITLE),
    text: "",
    view,
    layers: structuredClone(layers),
  };
}

/** Purpose: the chapter without a map view of its own (the map then stays where it is when it opens). */
export function withoutView(c: Chapter): Chapter {
  const out = { ...c };
  delete out.view;
  return out;
}

/** Purpose: the chapters of a saved document, or none (a missing or odd document). */
export function chaptersOf(doc: StoryDoc | null | undefined): Chapter[] {
  return Array.isArray(doc?.chapters) ? doc.chapters : [];
}

/**
 * A chapter just added and not written yet (its title and text as it was made): kept on this device and shown in
 * its place, and saved with the story only once its title or text changes, so a story is not saved with empty
 * placeholder chapters (agents' bug log, 11 Dec: "Chapter 1", "Chapter 2" with no text).
 */
export interface ChapterDraft {
  chapter: Chapter;
  /** Its place among the chapters. */
  at: number;
}

/** Purpose: the saved chapters with the unwritten chapter in its place, as the Story tab shows them. */
export function withDraft(saved: readonly Chapter[], draft: ChapterDraft | null): Chapter[] {
  if (!draft || saved.some((c) => c.id === draft.chapter.id)) return [...saved];
  const at = Math.min(Math.max(draft.at, 0), saved.length);
  return [...saved.slice(0, at), draft.chapter, ...saved.slice(at)];
}

/**
 * Purpose: split the chapters the Story tab would save into what is saved and the chapter still unwritten.
 * Inputs: the chapters after a change, and the unwritten chapter before it (null: none). Output: the chapters to
 * save and the unwritten chapter now: null once its title or text changed (it is saved then) or it was deleted.
 */
export function splitDraft(
  next: readonly Chapter[],
  draft: ChapterDraft | null,
): { save: Chapter[]; draft: ChapterDraft | null } {
  const at = draft ? next.findIndex((c) => c.id === draft.chapter.id) : -1;
  if (!draft || at < 0) return { save: [...next], draft: null };
  const now = next[at]!;
  if (now.title !== draft.chapter.title || now.text !== draft.chapter.text)
    return { save: [...next], draft: null };
  return { save: next.filter((_, k) => k !== at), draft: { chapter: now, at } };
}

/** Purpose: move chapter `i` by `by` places (−1 up, +1 down); the same list when it cannot move. */
export function moveChapter(chapters: readonly Chapter[], i: number, by: number): Chapter[] {
  const j = i + by;
  if (i < 0 || i >= chapters.length || j < 0 || j >= chapters.length) return [...chapters];
  const next = [...chapters];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Purpose: the paragraphs of a chapter's text (blank lines between them), without empty ones. */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Purpose: move the map to a chapter's view in a flight (MapLibre jumps instead for people who asked their
 * system for less motion).
 * Side effects: moves the map.
 */
export function showView(map: Pick<MapLibreMap, "flyTo">, view: ChapterView): void {
  map.flyTo({
    center: view.center,
    zoom: view.zoom,
    bearing: view.bearing,
    pitch: view.pitch,
    duration: 2500,
  });
}
