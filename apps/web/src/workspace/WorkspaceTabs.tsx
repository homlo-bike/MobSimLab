import type { ReactNode } from "react";
import { useI18n } from "../i18n/i18n";
import { useScrollFade } from "../shell/scrollFade";
import type { Tab } from "../shell/route";

/** What both rows of tabs are given. */
interface TabsProps {
  projectId: string;
  /** The tabs the project has, in order. */
  tabs: readonly Tab[];
  /** The open tab. */
  tab: Tab;
  onTab: (t: Tab) => void;
  label: (t: Tab) => string;
  /** The tab's icon at a size in pixels. */
  icon: (t: Tab, size: number) => ReactNode;
}

/** Purpose: the project's tabs in the top bar (wide screens): links, so a tab opens in a new window too. */
export function TopTabs({ projectId, tabs, tab, onTab, label, icon }: TabsProps) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t("tab.label")}
      data-tour="tabs"
      // On a tablet held upright the tabs scroll sideways rather than push the buttons after them off screen.
      className="hidden h-full min-w-0 items-stretch gap-0.5 self-stretch overflow-x-auto overscroll-x-contain md:ms-2 md:flex"
    >
      {tabs.map((x) => (
        <a
          key={x}
          href={`/projects/${projectId}/${x}`}
          aria-current={tab === x ? "page" : undefined}
          data-tour={`tab-${x}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            onTab(x);
          }}
          className={`flex items-center gap-1.5 border-y-[3px] border-transparent px-2.5 font-medium whitespace-nowrap text-slate-700 no-underline hover:text-slate-900 lg:px-3.5 ${tab === x ? "border-b-blue-700 text-blue-700" : ""}`}
        >
          <span className="hidden xl:inline">{icon(x, 18)}</span>
          {label(x)}
        </a>
      ))}
    </nav>
  );
}

/** Purpose: the project's tabs along the bottom (phones). */
export function BottomTabs({ tabs, tab, onTab, label, icon }: Omit<TabsProps, "projectId">) {
  const { t } = useI18n();
  // Each tab keeps room for its name; more tabs than fit scroll sideways instead of cutting their names short.
  const strip = useScrollFade(tab);
  return (
    <nav
      ref={strip}
      aria-label={t("tab.label")}
      data-tour="tabs"
      className="scroll-fade flex h-16 shrink-0 overflow-x-auto overscroll-x-contain border-t border-slate-200 bg-white md:hidden"
    >
      {tabs.map((x) => (
        <button
          key={x}
          type="button"
          aria-current={tab === x ? "page" : undefined}
          data-tour={`tab-${x}`}
          onClick={() => onTab(x)}
          className={`flex min-w-16 flex-1 shrink-0 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${tab === x ? "text-blue-700" : "text-slate-500"}`}
        >
          {icon(x, 22)}
          <span className="max-w-full truncate px-0.5">{label(x)}</span>
        </button>
      ))}
    </nav>
  );
}

/**
 * Purpose: the row of views at the top of a tab's side panel (Simulator: test, journey, road, calendar; GIS:
 * streets, regions…; Create: the tools). Inputs: the row's name for screen readers, the views with their
 * labels and which is chosen, and what a click chooses.
 */
export function ViewSwitch<T extends string>({
  label,
  views,
  onChoose,
}: {
  label: string;
  /** `disabled`: why the view cannot be chosen yet, shown as its hover label. */
  views: readonly { id: T; label: string; chosen: boolean; disabled?: string }[];
  onChoose: (id: T) => void;
}) {
  const strip = useScrollFade(views.find((v) => v.chosen)?.id);
  return (
    <div
      ref={strip}
      className="scroll-fade shrink-0 overflow-x-auto overscroll-x-contain px-4 pt-3 pb-2 md:px-5 md:pt-5"
    >
      {/* As wide as the panel: a long label ("Demand zones") wraps onto two lines rather than being cut off at the
          edge; the strip scrolls only when a single word is still too wide. */}
      <div className="seg w-fit min-w-full" role="tablist" aria-label={label}>
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            aria-selected={v.chosen}
            aria-disabled={v.disabled ? true : undefined}
            aria-description={v.disabled}
            data-hover-label={v.disabled}
            className={
              // Whole class names only, so Tailwind finds each one; py-1 keeps a two-line label off the edges.
              `flex-auto py-1 leading-tight whitespace-normal ${v.disabled ? "opacity-50" : ""}`
            }
            onClick={() => !v.disabled && onChoose(v.id)}
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}
