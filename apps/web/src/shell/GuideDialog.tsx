import { Fragment, type ReactNode, useEffect, useState } from "react";
import { type Guide, guideEn, loadGuide } from "../i18n/guide";
import { useI18n } from "../i18n/i18n";
import { Dialog } from "./Dialog";
import { PlayIcon } from "./icons";

/** Purpose: a paragraph of the guide with its **bold** names of buttons and tabs. */
function rich(text: string): ReactNode {
  return text
    .split(/\*\*(.+?)\*\*/g)
    .map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));
}

/**
 * The guide to the whole app, as text (account menu → Guide): a list of contents and one section per part of
 * the app. In a project it starts the guided tour; elsewhere it says to open a project for it.
 */
export function GuideDialog({ onTour, onClose }: { onTour: (() => void) | null; onClose: () => void }) {
  const { t, language } = useI18n();
  const [guide, setGuide] = useState<Guide>(guideEn);
  useEffect(() => {
    let stop = false;
    void loadGuide(language).then((g) => {
      if (!stop) setGuide(g);
    });
    return () => {
      stop = true;
    };
  }, [language]);
  const go = (id: string) => document.getElementById(`guide-${id}`)?.scrollIntoView({ block: "start" });
  return (
    <Dialog
      title={t("guide.title")}
      subtitle={t("guide.hint")}
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <button type="button" className="btn btn-dark" onClick={onClose}>
          {t("common.close")}
        </button>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <p className="min-w-48 flex-1 text-sm text-slate-700">
          {onTour ? t("help.tourHint") : t("guide.tourInProject")}
        </p>
        {onTour && (
          <button type="button" className="btn btn-pri" onClick={onTour}>
            <PlayIcon size={18} />
            {t("help.tour")}
          </button>
        )}
      </div>
      <nav aria-label={t("guide.contents")} className="mb-2">
        <div className="caps mb-1.5">{t("guide.contents")}</div>
        <ol className="m-0 grid list-none grid-cols-1 gap-x-4 p-0 sm:grid-cols-2">
          {guide.map((s) => (
            <li key={s.id}>
              <a
                href={`#guide-${s.id}`}
                className="block py-1 text-blue-700 underline-offset-2 hover:underline"
                onClick={(e) => {
                  e.preventDefault();
                  go(s.id);
                }}
              >
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      {guide.map((s) => (
        <section key={s.id} id={`guide-${s.id}`} className="scroll-mt-2 border-t border-slate-200 pt-4 mt-4">
          <h3 className="mb-2 text-base font-semibold">{s.title}</h3>
          {s.body.map((p, i) => (
            <p key={i} className="mb-2.5 leading-relaxed text-slate-700">
              {rich(p)}
            </p>
          ))}
        </section>
      ))}
    </Dialog>
  );
}
