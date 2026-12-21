import type { Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { useScenarios } from "../features/scenarios/useScenarios";
import {
  type Chapter,
  chaptersOf,
  type ChapterDraft,
  showView,
  splitDraft,
  type StoryDoc,
  withDraft,
} from "../features/story/story";
import { asLayerStack, type LayerStack } from "../map/layerStack";
import type { Tab } from "../shell/route";

/**
 * Purpose: the story map of an open project (#290): its chapters (with one just added and not written yet), the
 * chapter open on the Story tab, presenting it full screen, and the layer list the map shows: the open
 * chapter's on the Story tab, else the person's own.
 * Inputs: the project's id, the open tab, whether the person may change the project, its drawings (as the
 * scenario shows them), the map, and the person's layer list with what saves it.
 * Output: the chapters and the one open with what picks it, `saveChapters` (undefined when the person may not),
 * the chapter "Add chapter" just made, the layer list with whether and how it can change, whether the story is
 * shown, and what starts and stops presenting it.
 * Side effects: saves the story; flies the map to the chapter opened; while presenting, asks for the browser's
 * full screen and ends the presentation when it is left or the Story tab closes.
 */
export function useStoryMap({
  projectId,
  tab,
  editable,
  drawings,
  map,
  layerStack,
  onLayerStack,
}: {
  projectId: string;
  tab: Tab;
  editable: boolean;
  drawings: ReturnType<typeof useScenarios>["drawings"];
  map: MapLibreMap | null;
  layerStack?: LayerStack | string[];
  onLayerStack?: (stack: LayerStack) => void;
}) {
  // The story map (#290): the chapter open on the Story tab, whether it is being presented full screen, and the
  // layer list changed while presenting or by someone who cannot edit (until another chapter opens).
  const [storyPick, setStoryPickState] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [storyLocal, setStoryLocal] = useState<LayerStack | null>(null);
  const setStoryPick = useCallback((id: string | null) => {
    setStoryPickState(id);
    setStoryLocal(null);
  }, []);
  const ownStack = useMemo(() => asLayerStack(layerStack), [layerStack]);
  // The story map (#290): on the Story tab the chapter open shows its own layer list. Owners and Editors change
  // that chapter's layers in Map layers; others (and anyone while presenting) change them until another chapter.
  const storyDoc = drawings.doc<StoryDoc>("story");
  // A chapter just added is saved only once its title or text is written.
  const [storyDraft, setStoryDraft] = useState<ChapterDraft | null>(null);
  const madeChapter = useRef<Chapter | null>(null);
  useEffect(() => setStoryDraft(null), [projectId]);
  const savedChapters = useMemo(() => chaptersOf(storyDoc), [storyDoc]);
  const chapters = useMemo(() => withDraft(savedChapters, storyDraft), [savedChapters, storyDraft]);
  const storyChapter = tab === "story" ? (chapters.find((c) => c.id === storyPick) ?? null) : null;
  const chapterStack = useMemo(
    () => (storyChapter ? asLayerStack(storyChapter.layers) : null),
    [storyChapter],
  );
  const stack = (storyChapter && storyLocal) ?? chapterStack ?? ownStack;
  const saveChapters =
    editable && drawings.loaded
      ? (next: Chapter[]) => {
          // The chapter "Add chapter" just made is unwritten too.
          const made = madeChapter.current;
          madeChapter.current = null;
          const at = made ? next.findIndex((c) => c.id === made.id) : -1;
          const before = storyDraft ?? (made && at >= 0 ? { chapter: made, at } : null);
          const { save, draft } = splitDraft(next, before);
          setStoryDraft(draft);
          if (JSON.stringify(save) !== JSON.stringify(savedChapters))
            drawings.set("story", { chapters: save } satisfies StoryDoc);
        }
      : undefined;
  const stackSink = useRef<((next: LayerStack) => void) | undefined>(undefined);
  stackSink.current = storyChapter
    ? saveChapters && !presenting
      ? (next) => saveChapters(chapters.map((c) => (c.id === storyChapter.id ? { ...c, layers: next } : c)))
      : setStoryLocal
    : onLayerStack;
  const canStack = Boolean(stackSink.current);
  // The same function on every render, so the map does not lay out its layers again for nothing.
  const onStack = useCallback((next: LayerStack) => stackSink.current?.(next), []);
  // The map flies to the chapter opened, and again when its view is changed.
  const chapterView = storyChapter?.view ? JSON.stringify(storyChapter.view) : null;
  useEffect(() => {
    // A chapter without a map view of its own leaves the map where it is.
    if (map && storyChapter?.view) showView(map, storyChapter.view);
    // The chapter's id and view say when to move; its title and text do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the chapter's id and view say when to move
  }, [map, storyChapter?.id, chapterView]);
  // The presenter view: the map fills the screen (the browser's full screen where it can) with the chapter over it.
  const storyShown = presenting && storyChapter !== null;
  const startStory = () => {
    if (!storyChapter && chapters[0]) setStoryPick(chapters[0].id);
    setPresenting(true);
  };
  useEffect(() => {
    if (tab !== "story" || !chapters.length) setPresenting(false);
  }, [tab, chapters.length]);
  useEffect(() => {
    if (!storyShown) return;
    let full = false;
    // Leaving the browser's full screen (Escape, or its own button) ends the presentation too.
    const onChange = () => {
      if (document.fullscreenElement) full = true;
      else if (full) setPresenting(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    if (document.fullscreenEnabled && !document.fullscreenElement)
      document.documentElement.requestFullscreen?.().catch(() => {});
    const resize = requestAnimationFrame(() => map?.resize());
    return () => {
      cancelAnimationFrame(resize);
      document.removeEventListener("fullscreenchange", onChange);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      requestAnimationFrame(() => map?.resize());
    };
  }, [storyShown, map]);
  return {
    setStoryPick,
    setPresenting,
    chapters,
    storyChapter,
    stack,
    saveChapters,
    madeChapter,
    canStack,
    onStack,
    storyShown,
    startStory,
  };
}
