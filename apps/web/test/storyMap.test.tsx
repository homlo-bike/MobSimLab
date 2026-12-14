import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type Chapter,
  chapterFrom,
  chaptersOf,
  moveChapter,
  paragraphs,
  showView,
  splitDraft,
  viewOf,
  withDraft,
  withoutView,
} from "../src/features/story/story";
import { StoryPanel } from "../src/features/story/StoryPanel";
import { StoryPresenter } from "../src/features/story/StoryPresenter";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const view = { center: [36.29, 33.51] as [number, number], zoom: 13, bearing: 0, pitch: 0 };
const chapter = (id: string, title: string, text = ""): Chapter => ({
  id,
  title,
  text,
  view,
  layers: { visible: { "element:tracks": false } },
});
const three = [
  chapter("a", "Marjeh"),
  chapter("b", "Hejaz", "First line.\n\nSecond line."),
  chapter("c", ""),
];

describe("story map chapters (#290)", () => {
  it("takes the map's view rounded and within the saved limits", () => {
    const map = {
      getCenter: () => ({ lng: 36.291234567, lat: 33.511234567 }),
      getZoom: () => 13.4567,
      getBearing: () => -27.345,
      getPitch: () => 120,
    };
    expect(viewOf(map as unknown as Parameters<typeof viewOf>[0])).toEqual({
      center: [36.291235, 33.511235],
      zoom: 13.46,
      bearing: -27.3,
      pitch: 85,
    });
  });

  it("makes a chapter with its own copy of the layer list", () => {
    const layers = { visible: { "street:lanes": true } };
    const c = chapterFrom(view, layers, "Chapter 1");
    layers.visible["street:lanes"] = false;
    expect(c.layers).toEqual({ visible: { "street:lanes": true } });
    expect(c.text).toBe("");
    expect(c.id).toMatch(/^ch-/);
  });

  it("moves chapters, reads a missing document as none and splits text into paragraphs", () => {
    expect(moveChapter(three, 0, 1).map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(moveChapter(three, 0, -1).map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(chaptersOf(null)).toEqual([]);
    expect(chaptersOf({ chapters: three })).toBe(three);
    expect(paragraphs("One\nstill one\n\n\n  Two  \n\n")).toEqual(["One\nstill one", "Two"]);
  });

  it("flies the map to a chapter's view", () => {
    const flyTo = vi.fn();
    showView({ flyTo } as never, { ...view, bearing: 30, pitch: 40 });
    expect(flyTo).toHaveBeenCalledWith({
      center: [36.29, 33.51],
      zoom: 13,
      bearing: 30,
      pitch: 40,
      duration: 2500,
    });
  });
});

describe("a chapter added but not written yet", () => {
  const fresh = chapter("n", "Chapter 2");

  it("is shown in its place but not saved until its title or text is written", () => {
    const saved = [three[0]!, three[1]!];
    const shown = withDraft(saved, { chapter: fresh, at: 1 });
    expect(shown.map((c) => c.id)).toEqual(["a", "n", "b"]);
    // Adding it saves nothing new.
    expect(splitDraft(shown, { chapter: fresh, at: 1 })).toEqual({
      save: saved,
      draft: { chapter: fresh, at: 1 },
    });
    // Its layers change, and another chapter is edited: still unwritten, the other edit is saved.
    const moved = { ...fresh, layers: { visible: { "element:tracks": true } } };
    const edited = [three[0]!, moved, { ...three[1]!, title: "Hejaz station" }];
    expect(splitDraft(edited, { chapter: fresh, at: 1 })).toEqual({
      save: [three[0]!, { ...three[1]!, title: "Hejaz station" }],
      draft: { chapter: moved, at: 1 },
    });
    // Written: saved with the rest, in its place.
    const written = [three[0]!, { ...fresh, text: "The tram turns here." }, three[1]!];
    expect(splitDraft(written, { chapter: fresh, at: 1 })).toEqual({ save: written, draft: null });
    expect(
      splitDraft(
        written.map((c) => (c.id === "n" ? { ...fresh, title: "Marjeh" } : c)),
        {
          chapter: fresh,
          at: 1,
        },
      ).draft,
    ).toBeNull();
    // Deleted: gone, nothing to save of it.
    expect(splitDraft(saved, { chapter: fresh, at: 1 })).toEqual({ save: saved, draft: null });
  });
});

describe("Story tab panel", () => {
  it("adds a chapter after the one open and opens it", () => {
    const onChapters = vi.fn();
    const onPick = vi.fn();
    const made = chapter("new", "Chapter 4");
    const newChapter = vi.fn(() => made);
    render(
      <StoryPanel
        chapters={three}
        picked="a"
        onPick={onPick}
        onPresent={() => {}}
        onChapters={onChapters}
        newChapter={newChapter}
        onView={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add chapter" }));
    expect(newChapter).toHaveBeenCalledWith("Chapter 2");
    expect(onChapters.mock.calls[0]![0].map((c: Chapter) => c.id)).toEqual(["a", "new", "b", "c"]);
    expect(onPick).toHaveBeenCalledWith("new");
  });

  it("edits the open chapter's title and asks before deleting it", () => {
    const onChapters = vi.fn();
    const onPick = vi.fn();
    render(
      <StoryPanel
        chapters={three}
        picked="b"
        onPick={onPick}
        onPresent={() => {}}
        onChapters={onChapters}
        newChapter={() => null}
        onView={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Hejaz station" } });
    expect(onChapters.mock.calls[0]![0][1].title).toBe("Hejaz station");

    vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onChapters).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onChapters.mock.calls[1]![0].map((c: Chapter) => c.id)).toEqual(["a", "c"]);
    // The chapter that took its place opens.
    expect(onPick).toHaveBeenLastCalledWith("c");
  });

  it("sets the chapter's map view with the map button, and a press with a view set clears it", () => {
    const onView = vi.fn();
    const noView = withoutView(three[1]!);
    const { rerender } = render(
      <StoryPanel
        chapters={[three[0]!, noView, three[2]!]}
        picked="b"
        onPick={() => {}}
        onPresent={() => {}}
        onChapters={() => {}}
        onView={onView}
      />,
    );
    const set = screen.getByRole("button", { name: "Set map view" });
    expect(set.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(set);
    expect(onView).toHaveBeenLastCalledWith("b", true);

    rerender(
      <StoryPanel
        chapters={three}
        picked="b"
        onPick={() => {}}
        onPresent={() => {}}
        onChapters={() => {}}
        onView={onView}
      />,
    );
    const clear = screen.getByRole("button", { name: "Clear map view" });
    expect(clear.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(clear);
    expect(onView).toHaveBeenLastCalledWith("b", false);
    expect(noView.view).toBeUndefined();
  });

  it("shows people who cannot edit the chapters and their text, without editing", () => {
    const onPresent = vi.fn();
    render(<StoryPanel chapters={three} picked="b" onPick={() => {}} onPresent={onPresent} />);
    expect(screen.queryByRole("button", { name: "Add chapter" })).toBeNull();
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(screen.getByText("Second line.")).toBeTruthy();
    expect(screen.getByText("Untitled chapter")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Present" }));
    expect(onPresent).toHaveBeenCalled();
  });

  it("cannot present a story without chapters", () => {
    render(<StoryPanel chapters={[]} picked={null} onPick={() => {}} onPresent={() => {}} />);
    expect((screen.getByRole("button", { name: "Present" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("This project has no story yet.")).toBeTruthy();
  });
});

describe("presenter view", () => {
  it("shows the chapter and moves with the keys and buttons", () => {
    const onIndex = vi.fn();
    const onClose = vi.fn();
    render(<StoryPresenter chapters={three} index={1} onIndex={onIndex} onClose={onClose} />);
    expect(screen.getByText("Chapter 2 of 3")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Hejaz" })).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "PageUp" });
    fireEvent.keyDown(window, { key: "End" });
    fireEvent.keyDown(window, { key: "Home" });
    expect(onIndex.mock.calls.map((c) => c[0])).toEqual([2, 0, 2, 0]);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onIndex).toHaveBeenLastCalledWith(2);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ends on the last chapter", () => {
    const onClose = vi.fn();
    const onIndex = vi.fn();
    render(<StoryPresenter chapters={three} index={2} onIndex={onIndex} onClose={onClose} />);
    expect(screen.getByRole("heading", { name: "Untitled chapter" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(onIndex).toHaveBeenLastCalledWith(2);
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    expect(onClose).toHaveBeenCalled();
  });
});
