import { useState } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { checkRule } from "../workspace/checkRules";
import { type CheckGroup, type CheckSeverity, useCheckGroups, useReopenCheck } from "./checks";

const DOT: Record<CheckSeverity, string> = {
  error: "bg-red-600",
  warning: "bg-amber-500",
  info: "bg-slate-400",
  ok: "bg-emerald-600",
};
const RANK: Record<CheckSeverity, number> = { error: 0, warning: 1, info: 2, ok: 3 };

/** Which checks the list shows: all of them, or only the errors or only the warnings. */
export type CheckFilter = "all" | "error" | "warning";

/** Purpose: the tools that have checks now, and how many errors and warnings they hold. */
export function useCheckCounts(): { groups: CheckGroup[]; errors: number; warnings: number } {
  const groups = useCheckGroups().filter((g) => g.items.length > 0);
  const errors = groups.reduce((n, g) => n + g.items.filter((i) => i.severity === "error").length, 0);
  const warnings = groups.reduce((n, g) => n + g.items.filter((i) => i.severity === "warning").length, 0);
  return { groups, errors, warnings };
}

/**
 * Purpose: the live checks of every drawing tool (street lines, railway, depots and the plugins' tools), grouped by
 * tool, errors first; a check shows its place on the map, opening its tool again when it is closed. Used by the
 * notifications (bell) list and by the Checks tab of the message console.
 * Inputs: `onPick`, called before a check is shown (the bell closes its list); `menu` when the list is in a menu;
 * `filter` to show only the errors or only the warnings (the Checks tab of the console).
 */
export function CheckList({
  onPick,
  menu = false,
  filter = "all",
}: {
  onPick?: () => void;
  menu?: boolean;
  filter?: CheckFilter;
}) {
  const { t } = useI18n();
  const { groups: all } = useCheckCounts();
  const reopen = useReopenCheck();
  // The check whose fix is open under it (its tool and text); the bell's menu shows no fixes.
  const [opened, setOpened] = useState<string | null>(null);
  if (all.length === 0) return <p className="px-3 pb-3 text-sm text-slate-500">{t("checks.none")}</p>;
  const groups =
    filter === "all"
      ? all
      : all
          .map((g) => ({ ...g, items: g.items.filter((i) => i.severity === filter) }))
          .filter((g) => g.items.length > 0);
  if (groups.length === 0)
    return (
      <p className="px-3 py-3 text-sm text-slate-500">
        {t(filter === "error" ? "checks.noErrors" : "checks.noWarnings")}
      </p>
    );
  return (
    <>
      {groups.map((g) => (
        <section key={g.source} aria-label={g.label} className="pb-1">
          <h3 className="caps px-3 pt-3 pb-1">
            {g.label}
            {!g.live && <span className="ms-1 normal-case">· {t("checks.lastOpened")}</span>}
          </h3>
          <ul className="m-0 flex list-none flex-col p-0" aria-label={g.label}>
            {[...g.items]
              .sort((x, y) => RANK[x.severity] - RANK[y.severity])
              .map((i, k) => {
                const content = (
                  <>
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[i.severity]}`}
                      aria-label={t(`severity.${i.severity}`)}
                    />
                    <span className="min-w-0 flex-1 text-sm font-normal break-words">
                      {i.text}
                      {i.detail && <span className="block text-xs text-slate-500">{i.detail}</span>}
                      {i.rule && checkRule(i.rule) && (
                        <span className="block text-xs text-slate-500">
                          {t("checks.ruleDetail", {
                            rule: t(`checkRule.${i.rule}` as MessageKey),
                            cite: checkRule(i.rule)!.cite,
                          })}
                        </span>
                      )}
                    </span>
                  </>
                );
                // A live check shows its element; any other opens its tool, which then shows it.
                const show = i.onShow ?? (reopen ? () => reopen(g, i) : null);
                // Under a check, once clicked: what to do about it and the changes that mend it.
                const fixable = !menu && (Boolean(i.advice) || (i.fixes?.length ?? 0) > 0);
                const key = `${g.source}\u0000${i.text}`;
                const open = fixable && opened === key;
                return (
                  <li key={k}>
                    {show || fixable ? (
                      <button
                        type="button"
                        role={menu ? "menuitem" : undefined}
                        aria-expanded={fixable ? open : undefined}
                        className="menu-item min-h-0 items-start py-1.5"
                        onClick={() => {
                          onPick?.();
                          show?.();
                          if (fixable) setOpened(open ? null : key);
                        }}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-start gap-2.5 px-3 py-1.5">{content}</div>
                    )}
                    {open && (
                      <div className="flex flex-col gap-1.5 ps-8 pe-3 pb-2" data-testid="check-fix">
                        {i.advice && <p className="text-sm text-slate-700">{i.advice}</p>}
                        {i.fixes && i.fixes.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {i.fixes.map((f) => (
                              <button
                                key={f.label}
                                type="button"
                                className="btn min-h-9 text-sm"
                                onClick={f.run}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </>
  );
}
