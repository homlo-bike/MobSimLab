import { useI18n } from "../i18n/i18n";
import type { BinnedProject } from "./api";

/**
 * Purpose: the projects home's Bin: the projects the person owns and deleted, each with the day it is removed for
 * good (30 days after it was deleted, as the delete dialog says) and a Restore button.
 */
export function ProjectBin({
  items,
  restoring,
  onRestore,
}: {
  items: BinnedProject[];
  /** The id of the project being restored, while its request runs. */
  restoring: string | null;
  onRestore: (p: BinnedProject) => void;
}) {
  const { t, language } = useI18n();
  const day = new Intl.DateTimeFormat(language, { dateStyle: "medium" });
  return (
    <section aria-label={t("home.bin")} className="mt-5">
      <h2 className="caps mb-2 px-4 md:px-0">{t("home.bin")}</h2>
      <p className="mb-3 px-4 text-sm text-slate-600 md:px-0">{t("home.binNote")}</p>
      <ul className="m-0 list-none border-t border-slate-200 p-0 md:rounded-xl md:border md:bg-white">
        {items.map((p) => (
          <li
            key={p.id}
            className="flex min-h-15 items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 last:border-b-0 md:bg-transparent"
          >
            <span className="block min-w-0 flex-1">
              <span className="bidi-name block truncate font-semibold">{p.name}</span>
              <span id={`bin-${p.id}`} className="block truncate text-xs text-slate-500">
                {t("home.binUntil", { date: day.format(new Date(p.purgeAt)) })}
              </span>
            </span>
            <button
              type="button"
              className="btn"
              aria-describedby={`bin-${p.id}`}
              aria-label={`${t("home.restore")} ${p.name}`}
              disabled={restoring !== null}
              onClick={() => onRestore(p)}
            >
              {t("home.restore")}
            </button>
          </li>
        ))}
        {items.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">{t("home.none")}</li>}
      </ul>
    </section>
  );
}
