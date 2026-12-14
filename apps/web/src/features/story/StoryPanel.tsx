import { useId } from "react";
import { useI18n } from "../../i18n/i18n";
import { MapIcon, MapViewIcon } from "../../shell/icons";
import { type Chapter, MAX_CHAPTERS, MAX_TEXT, MAX_TITLE, moveChapter, paragraphs } from "./story";

/**
 * Purpose: the Story tab's panel (#290): the story map's chapters in order. Picking one moves the map to its view
 * with its layers. Owners and Editors add, edit, reorder and delete chapters; everyone can present the story.
 * Inputs: the chapters, the one picked, and (Owners and Editors only) how to save the chapters and how to make
 * a new chapter from the map as it is now.
 */
export function StoryPanel({
  chapters,
  picked,
  onPick,
  onPresent,
  onChapters,
  newChapter,
  onView,
}: {
  chapters: readonly Chapter[];
  /** The id of the chapter open, or null. */
  picked: string | null;
  onPick: (id: string | null) => void;
  /** Present the story full screen, from the chapter picked (else the first). */
  onPresent: () => void;
  /** Save the chapters; absent for people who cannot edit the project. */
  onChapters?: (next: Chapter[]) => void;
  /** A new chapter showing the map as it is now (null before the map is ready). */
  newChapter?: (title: string) => Chapter | null;
  /** Give a chapter the map view shown now (`use`), or take its map view away. */
  onView?: (id: string, use: boolean) => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const textId = useId();
  const editable = Boolean(onChapters);
  const i = chapters.findIndex((c) => c.id === picked);
  const chapter = i >= 0 ? chapters[i]! : null;
  const full = chapters.length >= MAX_CHAPTERS;

  const update = (id: string, change: Partial<Chapter>) =>
    onChapters?.(chapters.map((c) => (c.id === id ? { ...c, ...change } : c)));
  const add = () => {
    // A new chapter goes after the one open, else at the end, and is named by its place.
    const at = i >= 0 ? i + 1 : chapters.length;
    const c = newChapter?.(t("story.newTitle", { n: at + 1 }));
    if (!c || !onChapters) return;
    onChapters([...chapters.slice(0, at), c, ...chapters.slice(at)]);
    onPick(c.id);
  };
  const remove = (id: string) => {
    if (!onChapters) return;
    const k = chapters.findIndex((c) => c.id === id);
    const next = chapters.filter((c) => c.id !== id);
    onChapters(next);
    onPick(next[Math.min(k, next.length - 1)]?.id ?? null);
  };

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-5">
      <div>
        <h2 className="m-0 text-lg font-semibold">{t("story.title")}</h2>
        <p className="mt-1 mb-0 text-slate-600">{editable ? t("story.intro") : t("story.introView")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-pri" disabled={!chapters.length} onClick={onPresent}>
          {t("story.present")}
        </button>
        {editable && (
          <button
            type="button"
            className="btn"
            disabled={full || !newChapter}
            title={full ? t("story.full", { n: MAX_CHAPTERS }) : undefined}
            onClick={add}
          >
            {t("story.add")}
          </button>
        )}
      </div>

      {chapters.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed border-slate-300 px-3.5 py-3 text-slate-600">
          {editable ? t("story.emptyEdit") : t("story.empty")}
        </p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-1 p-0" aria-label={t("story.chapters")}>
          {chapters.map((c, k) => (
            <li key={c.id}>
              <button
                type="button"
                className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-start font-medium ${
                  c.id === picked ? "bg-blue-50 text-blue-800" : "text-slate-900 hover:bg-slate-100"
                }`}
                aria-current={c.id === picked ? "true" : undefined}
                onClick={() => onPick(c.id === picked ? null : c.id)}
              >
                <span className="w-6 shrink-0 text-end text-slate-500 tabular-nums">{k + 1}</span>
                <span className="truncate">{c.title.trim() || t("story.untitled")}</span>
              </button>
            </li>
          ))}
        </ol>
      )}

      {chapter && editable && (
        <section className="flex flex-col gap-3 border-t border-slate-200 pt-4" aria-label={t("story.edit")}>
          <div>
            <label htmlFor={titleId} className="font-medium">
              {t("story.chapterTitle")}
            </label>
            <input
              id={titleId}
              className="input mt-1 w-full"
              value={chapter.title}
              maxLength={MAX_TITLE}
              onChange={(e) => update(chapter.id, { title: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor={textId} className="font-medium">
              {t("story.text")}
            </label>
            <textarea
              id={textId}
              className="input mt-1 w-full py-2"
              rows={7}
              value={chapter.text}
              maxLength={MAX_TEXT}
              onChange={(e) => update(chapter.id, { text: e.target.value })}
            />
            <p className="mt-1 mb-0 text-xs text-slate-500">{t("story.textHint")}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            {/* A map: press to give the chapter the map view shown now; with a view set it shows a pin, and a
                press takes the view away. */}
            <button
              type="button"
              className={`icon-btn self-start ${chapter.view ? "bg-blue-50 text-blue-800" : ""}`}
              aria-label={chapter.view ? t("story.clearView") : t("story.useView")}
              aria-pressed={Boolean(chapter.view)}
              disabled={!onView}
              data-testid="story-view"
              onClick={() => onView?.(chapter.id, !chapter.view)}
            >
              {chapter.view ? <MapViewIcon /> : <MapIcon />}
            </button>
            <p className="m-0 text-xs text-slate-500">{t("story.layersHint")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost min-h-9"
              disabled={i === 0}
              onClick={() => onChapters?.(moveChapter(chapters, i, -1))}
            >
              {t("story.moveUp")}
            </button>
            <button
              type="button"
              className="btn btn-ghost min-h-9"
              disabled={i === chapters.length - 1}
              onClick={() => onChapters?.(moveChapter(chapters, i, 1))}
            >
              {t("story.moveDown")}
            </button>
            <button
              type="button"
              className="btn btn-ghost min-h-9 text-red-700"
              onClick={() =>
                window.confirm(
                  t("story.confirmDelete", { name: chapter.title.trim() || t("story.untitled") }),
                ) && remove(chapter.id)
              }
            >
              {t("story.delete")}
            </button>
          </div>
        </section>
      )}

      {chapter && !editable && (
        <section className="border-t border-slate-200 pt-4">
          <h3 className="m-0 text-base font-semibold">{chapter.title.trim() || t("story.untitled")}</h3>
          {paragraphs(chapter.text).map((p, k) => (
            <p key={k} className="mt-2 mb-0 whitespace-pre-line text-slate-700">
              {p}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}
