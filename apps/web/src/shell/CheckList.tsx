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
 * Inputs: `onPick`, called before a check is shown (the bell closes its list); `menu` when the list is in a menu.
 */
export function CheckList({ onPick, menu = false }: { onPick?: () => void; menu?: boolean }) {
  const { t } = useI18n();
  const { groups } = useCheckCounts();
  const reopen = useReopenCheck();
  if (groups.length === 0) return <p className="px-3 pb-3 text-sm text-slate-500">{t("checks.none")}</p>;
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
                return (
                  <li key={k}>
                    {show ? (
                      <button
                        type="button"
                        role={menu ? "menuitem" : undefined}
                        className="menu-item min-h-0 items-start py-1.5"
                        onClick={() => {
                          onPick?.();
                          show();
                        }}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-start gap-2.5 px-3 py-1.5">{content}</div>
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
