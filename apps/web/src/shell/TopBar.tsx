import type { ReactNode } from "react";
import { useI18n } from "../i18n/i18n";
import { InfoIcon } from "./icons";

/** The short name the top bar shows inside a project, where the space goes to the project and its tabs. */
export const SHORT_BRAND = "MSL";

/**
 * The top bar on every signed-in page: the instance name (back to the projects home; `MSL` inside a project),
 * whatever the page puts in the middle (project name and tabs), the page's own buttons (`actions`) and the
 * account menu, which also holds Help and About. Without an account menu (the static viewer) the About (!)
 * button stands on its own.
 */
export function TopBar({
  brand,
  short = false,
  onHome,
  onAbout,
  account,
  actions,
  children,
}: {
  brand: string;
  /** Show `MSL` instead of the instance name (inside a project). */
  short?: boolean;
  onHome: () => void;
  onAbout: () => void;
  account: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-2 md:gap-2 md:px-3">
      <a
        href="/"
        title={short ? brand : undefined}
        aria-label={short ? brand : undefined}
        className={`${children ? "hidden md:block" : ""} shrink-0 truncate rounded-lg px-2 py-2 text-[15px] font-bold text-slate-900 no-underline hover:bg-slate-100 ${short ? "" : "me-1 md:me-2"}`}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onHome();
        }}
      >
        {short ? SHORT_BRAND : brand}
      </a>
      {children}
      <span className="flex-1" />
      {actions}
      {!account && (
        <button
          type="button"
          className="icon-btn"
          aria-label={t("about.title")}
          aria-haspopup="dialog"
          onClick={onAbout}
        >
          <InfoIcon />
        </button>
      )}
      {account}
    </header>
  );
}
