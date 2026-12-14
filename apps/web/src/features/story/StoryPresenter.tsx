import { useEffect, useRef } from "react";
import { useI18n } from "../../i18n/i18n";
import { CloseIcon } from "../../shell/icons";
import { type Chapter, paragraphs } from "./story";

/**
 * Purpose: the story map's presenter view (#290), drawn over the map while the map fills the screen: the open
 * chapter's title and text in a box, the chapter number, and buttons to go back, go on and stop. The arrow
 * keys, Page Up and Page Down, the space bar, Home and End move between chapters, and Escape stops.
 * Inputs: the chapters, the one shown, how to show another, and how to stop.
 */
export function StoryPresenter({
  chapters,
  index,
  onIndex,
  onClose,
}: {
  chapters: readonly Chapter[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const chapter = chapters[index];
  const last = chapters.length - 1;
  const box = useRef<HTMLDivElement>(null);
  const keys = useRef({ index, last, onIndex, onClose });
  keys.current = { index, last, onIndex, onClose };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const k = keys.current;
      const to = (i: number) => {
        e.preventDefault();
        k.onIndex(Math.min(k.last, Math.max(0, i)));
      };
      if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ")
        to(k.index + 1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") to(k.index - 1);
      else if (e.key === "Home") to(0);
      else if (e.key === "End") to(k.last);
      else if (e.key === "Escape") {
        e.preventDefault();
        k.onClose();
      }
    };
    // Before the map's own keys, so the arrows go to the next chapter and do not pan the map.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // The box takes the focus, so a screen reader reads the chapter, and the keys work at once.
  useEffect(() => box.current?.focus(), [index]);

  if (!chapter) return null;
  return (
    <>
      <button
        type="button"
        className="icon-btn absolute top-3 end-3 z-20 bg-white/90 shadow-md"
        aria-label={t("story.stop")}
        data-hover-label={`${t("story.stop")} (Esc)`}
        onClick={onClose}
      >
        <CloseIcon />
      </button>
      <div
        ref={box}
        tabIndex={-1}
        role="region"
        aria-roledescription={t("story.chapter")}
        aria-label={chapter.title.trim() || t("story.untitled")}
        aria-live="polite"
        className="absolute start-3 end-3 bottom-8 z-20 flex max-h-[45%] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-xl outline-none md:start-6 md:end-auto md:bottom-10 md:max-h-[70%] md:w-[28rem]"
      >
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-5 pt-4 pb-3">
          <p className="caps m-0">{t("story.counter", { n: index + 1, total: chapters.length })}</p>
          <h2 className="mt-1 mb-0 text-xl font-semibold">{chapter.title.trim() || t("story.untitled")}</h2>
          {paragraphs(chapter.text).map((p, k) => (
            <p key={k} className="mt-2 mb-0 whitespace-pre-line text-slate-700">
              {p}
            </p>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-3 py-2">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={index === 0}
            onClick={() => onIndex(index - 1)}
          >
            {t("story.previous")}
          </button>
          <button
            type="button"
            className="btn btn-pri"
            onClick={() => (index === last ? onClose() : onIndex(index + 1))}
          >
            {index === last ? t("story.end") : t("story.next")}
          </button>
        </div>
      </div>
    </>
  );
}
