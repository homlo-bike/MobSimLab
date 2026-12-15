import { useState } from "react";
import { formatDateTime, useI18n } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import { send } from "../session/api";
import { Dialog } from "../shell/Dialog";
import { ChevronDownIcon } from "../shell/icons";
import { type PartConflict, usePartName } from "./AgentChanges";

type Op = "added" | "removed" | "changed";

/** One open proposal of an agent, as the API gives it (ADR-0035, agent extras). */
export interface Proposal {
  id: string;
  clientName: string;
  projectName: string;
  updatedAt: string;
  parts: {
    kind: string;
    tools: string[];
    conflict: boolean;
    changes: { path: string; op: Op; before?: string; after?: string }[];
    totalChanges: number;
  }[];
}

/** The colours of each kind of change: added green, changed amber, removed red. */
const OP_STYLE: Record<Op, { bar: string; chip: string; dot: string }> = {
  added: {
    bar: "bg-emerald-500",
    chip: "border-emerald-300 bg-emerald-50 text-emerald-900",
    dot: "bg-emerald-500",
  },
  changed: { bar: "bg-amber-400", chip: "border-amber-300 bg-amber-50 text-amber-900", dot: "bg-amber-400" },
  removed: { bar: "bg-red-500", chip: "border-red-300 bg-red-50 text-red-900", dot: "bg-red-500" },
};
const OPS: Op[] = ["added", "changed", "removed"];

/**
 * Purpose: what a part's changes touch, for the picture: the changes grouped by what they are in (the path's
 * first step, such as "lines") and then by the item (its second step, such as "id 3 (Line A)").
 * Output: groups in the order met, each with its items and the kind of change of each item (an item both added
 * and changed counts as added; any mix of kinds counts as changed).
 */
export function groupChanges(changes: Proposal["parts"][number]["changes"]) {
  const groups = new Map<string, Map<string, Op>>();
  for (const c of changes) {
    const [head = c.path, item = null] = c.path.split(" › ");
    const items = groups.get(head) ?? new Map<string, Op>();
    groups.set(head, items);
    const key = item ?? head;
    const was = items.get(key);
    items.set(key, was === undefined || was === c.op ? c.op : was === "added" ? "added" : "changed");
  }
  return [...groups].map(([name, items]) => ({
    name,
    items: [...items].map(([item, op]) => ({ item, op })),
  }));
}

/**
 * The changes agents propose instead of saving them (their connection, or the project, is set to Propose
 * changes), in their own window. Each proposal is drawn rather than listed: per saved part, a bar of how many
 * things are added, changed and removed, and a chip for each item touched, coloured the same way. The change by
 * change list is behind a toggle. Accept saves it as the person's own change; Reject drops it. When someone saved
 * a part since the agent started from it, Accept puts only the agent's changes onto the saved part, and says which
 * places both changed when they clash (nothing is saved then; there is no accepting anyway).
 * Inputs: the proposals (null until loaded), why loading them failed, reloading them (after one is answered, and
 * from Try again), and closing the window.
 */
export function ProposalsWindow({
  csrfToken,
  proposals,
  loadError,
  onDecided,
  onClose,
}: {
  csrfToken: string;
  proposals: Proposal[] | null;
  loadError: string | null;
  onDecided: () => Promise<void> | void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const part = usePartName();
  const [asked, setAsked] = useState<{ id: string; conflicts: PartConflict[] } | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (id: string, how: "accept" | "reject") => {
    setError(null);
    setStatus(null);
    try {
      if (how === "reject") {
        await send("POST", `/api/agents/proposals/${id}/reject`, csrfToken);
        setStatus(t("agentx.rejected"));
      } else {
        const r = await send<{ saved: string[]; conflicts: PartConflict[] }>(
          "POST",
          `/api/agents/proposals/${id}/accept`,
          csrfToken,
          {},
        );
        // Changes merged onto later saves unless both changed the same places: then nothing was saved.
        if (r.conflicts.length) return setAsked({ id, conflicts: r.conflicts });
        setStatus(t("agentx.acceptDone", { parts: r.saved.map(part).join(", ") }));
      }
      setAsked(null);
      await onDecided();
    } catch (e) {
      setError(engineErrorText(e));
    }
  };

  return (
    <Dialog title={t("agentx.proposals")} onClose={onClose} width="max-w-2xl">
      <section aria-label={t("agentx.proposals")} className="space-y-3 text-sm">
        {/* A failed load is not an empty list: say so, with a way to load again. */}
        {loadError && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-red-800"
          >
            <span className="min-w-0 flex-1">
              {t("agentx.proposalsFailed")} {loadError}
            </span>
            <button type="button" className="btn" onClick={() => void onDecided()}>
              {t("save.retry")}
            </button>
          </div>
        )}
        {!proposals && !loadError && <p role="status">{t("common.loading")}</p>}
        {proposals?.length === 0 && !loadError && <p className="text-slate-600">{t("agentx.noProposals")}</p>}
        {proposals?.map((p) => (
          <article key={p.id} className="space-y-3 rounded-xl border border-violet-200 bg-white px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="min-w-0 flex-1 font-semibold">
                {t("agentx.proposal", { client: p.clientName, project: p.projectName })}
              </strong>
              <span className="text-slate-500">{formatDateTime(p.updatedAt)}</span>
            </div>
            {p.parts.map((x) => {
              const count = (op: Op) => x.changes.filter((c) => c.op === op).length;
              const shown = x.changes.length || 1;
              const open = details === `${p.id}:${x.kind}`;
              return (
                <div key={x.kind} className="space-y-2" data-testid="proposal-part">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-semibold">{part(x.kind)}</h4>
                    <span className="text-slate-500">
                      {t("agentx.changeCount", { count: x.totalChanges })}
                    </span>
                    {x.conflict && (
                      <span className="tag bg-amber-100 text-amber-900" title={t("agentx.partConflict")}>
                        {t("agentx.conflictTag")}
                      </span>
                    )}
                  </div>
                  {/* The share of added, changed and removed among the changes, as one bar. */}
                  <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                    {OPS.map((op) => (
                      <div
                        key={op}
                        className={OP_STYLE[op].bar}
                        style={{ width: `${(100 * count(op)) / shown}%` }}
                      />
                    ))}
                  </div>
                  <ul className="flex flex-wrap gap-3 text-xs text-slate-600" aria-label={part(x.kind)}>
                    {OPS.filter((op) => count(op) > 0).map((op) => (
                      <li key={op} className="flex items-center gap-1.5">
                        <span className={`inline-block h-2.5 w-2.5 rounded-full ${OP_STYLE[op].dot}`} />
                        {t(`agentx.op.${op}`)} {count(op)}
                      </li>
                    ))}
                  </ul>
                  {groupChanges(x.changes).map((g) => (
                    <div key={g.name} className="flex flex-wrap items-center gap-1.5">
                      <span className="caps me-1">{g.name}</span>
                      {g.items.map((i) => (
                        <span
                          key={i.item}
                          className={`inline-flex max-w-full items-center truncate rounded-full border px-2 py-0.5 text-xs ${OP_STYLE[i.op].chip}`}
                          title={`${t(`agentx.op.${i.op}`)}: ${i.item}`}
                        >
                          {i.item}
                        </span>
                      ))}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn-ghost inline-flex min-h-9 items-center gap-1 rounded-lg text-sm font-medium"
                    aria-expanded={open}
                    onClick={() => setDetails(open ? null : `${p.id}:${x.kind}`)}
                  >
                    <span className={open ? "rotate-180" : ""}>
                      <ChevronDownIcon size={16} />
                    </span>
                    {t(open ? "agentx.hideDetails" : "agentx.showDetails")}
                  </button>
                  {open && (
                    <ul className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                      {x.changes.map((c, i) => (
                        <li key={i} className="flex flex-wrap items-baseline gap-x-2 break-all">
                          <span
                            className={`inline-block h-2 w-2 shrink-0 rounded-full ${OP_STYLE[c.op].dot}`}
                          />
                          <span className="font-mono text-slate-700">{c.path}</span>
                          {c.before !== undefined && (
                            <span className="font-mono text-red-800 line-through">{c.before}</span>
                          )}
                          {c.after !== undefined && (
                            <span className="font-mono text-emerald-800">{c.after}</span>
                          )}
                        </li>
                      ))}
                      {x.totalChanges > x.changes.length && (
                        <li className="text-slate-600">
                          {t("agentx.more", { count: x.totalChanges - x.changes.length })}
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-pri" onClick={() => void decide(p.id, "accept")}>
                {t("agentx.accept")}
              </button>
              <button type="button" className="btn" onClick={() => void decide(p.id, "reject")}>
                {t("agentx.reject")}
              </button>
            </div>
            {asked?.id === p.id && (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2"
              >
                <span className="min-w-0 flex-1">
                  {asked.conflicts.some((c) => c.objects?.length)
                    ? t("agentx.acceptConflict", {
                        parts: asked.conflicts.map((c) => part(c.kind)).join(", "),
                        objects: asked.conflicts.flatMap((c) => c.objects ?? []).join("; "),
                      })
                    : t("agentx.acceptTooOld", {
                        parts: asked.conflicts.map((c) => part(c.kind)).join(", "),
                      })}
                </span>
                <button type="button" autoFocus className="btn" onClick={() => setAsked(null)}>
                  {t("common.close")}
                </button>
              </div>
            )}
          </article>
        ))}
        {error && (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        )}
        <p role="status">{status}</p>
      </section>
    </Dialog>
  );
}
