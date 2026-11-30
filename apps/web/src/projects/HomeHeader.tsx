import type { ReactNode } from "react";
import { useI18n } from "../i18n/i18n";
import { SearchIcon } from "../shell/icons";

/**
 * Purpose: the top of a projects page: its title, the search field and, after it, the page's own buttons.
 * Used by the projects home and by the static viewer's home.
 * Inputs: the search text and what changes it; `children` are the buttons.
 */
export function HomeHeader({
  q,
  setQ,
  children,
}: {
  q: string;
  setQ: (q: string) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 pt-4 md:px-0 md:pt-0">
      <h1 className="m-0 flex-1 text-[26px] font-semibold tracking-tight">{t("home.title")}</h1>
      <label className="field order-last w-full md:order-none md:w-80">
        <SearchIcon size={18} />
        <input
          type="search"
          aria-label={t("home.search")}
          placeholder={t("home.search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>
      {children}
    </div>
  );
}
