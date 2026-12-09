import { useCallback, useEffect, useState } from "react";
import { formatDateTime, useI18n } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import { get, send } from "../session/api";
import { type PartConflict, usePartName } from "./AgentChanges";

/** One open proposal of an agent, as the API gives it (ADR-0035, agent extras). */
interface Proposal {
  id: string;
  clientName: string;
  projectName: string;
  updatedAt: string;
  parts: {
    kind: string;
    tools: string[];
    conflict: boolean;
    changes: { path: string; op: "added" | "removed" | "changed"; before?: string; after?: string }[];
    totalChanges: number;
  }[];
}

/**
 * The changes agents propose instead of saving them (their connection, or the project, is set to Propose
 * changes): per project, what each saved part would change, with Accept (saved as the person's own change) and
 * Reject. When someone saved a part since the agent started from it, Accept asks first. Shown only when there
 * are proposals.
 */
export function Proposals({ csrfToken }: { csrfToken: string }) {
  const { t } = useI18n();
  const part = usePartName();
  const [list, setList] = useState<Proposal[]>([]);
  const [asked, setAsked] = useState<{ id: string; conflicts: PartConflict[] } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList((await get<{ proposals: Proposal[] }>("/api/agents/proposals")).proposals);
    } catch (e) {
      setError(engineErrorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (id: string, how: "accept" | "reject", force = false) => {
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
          force ? { force: true } : {},
        );
        if (r.conflicts.length && !force) return setAsked({ id, conflicts: r.conflicts });
        setStatus(t("agentx.acceptDone", { parts: r.saved.map(part).join(", ") }));
      }
      setAsked(null);
      await load();
    } catch (e) {
      setError(engineErrorText(e));
    }
  };

  if (!list.length && !status && !error) return null;
  return (
    <section aria-label={t("agentx.proposals")} className="space-y-3">
      <h3 className="caps">{t("agentx.proposals")}</h3>
      {list.map((p) => (
        <article key={p.id} className="space-y-2 rounded-xl border border-violet-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="min-w-0 flex-1 font-semibold">
              {t("agentx.proposal", { client: p.clientName, project: p.projectName })}
            </strong>
            <span className="text-slate-500">{formatDateTime(p.updatedAt)}</span>
          </div>
          {p.parts.map((x) => (
            <div key={x.kind} className="space-y-1">
              <h4 className="font-semibold">{part(x.kind)}</h4>
              {x.conflict && <p className="text-amber-800">{t("agentx.partConflict")}</p>}
              <ul className="space-y-0.5 font-mono text-xs break-all">
                {x.changes.map((c, i) => (
                  <li key={i}>
                    {c.path}:{" "}
                    {c.op === "changed"
                      ? `${c.before} → ${c.after}`
                      : c.op === "added"
                        ? `${t("agentx.op.added")} ${c.after}`
                        : `${t("agentx.op.removed")} ${c.before}`}
                  </li>
                ))}
              </ul>
              {x.totalChanges > x.changes.length && (
                <p className="text-slate-600">
                  {t("agentx.more", { count: x.totalChanges - x.changes.length })}
                </p>
              )}
            </div>
          ))}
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
              role="alertdialog"
              aria-label={t("agentx.acceptAnyway")}
              className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2"
            >
              <span className="min-w-0 flex-1">
                {t("agentx.acceptConflict", { parts: asked.conflicts.map((c) => part(c.kind)).join(", ") })}
              </span>
              <button type="button" autoFocus className="btn" onClick={() => setAsked(null)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void decide(p.id, "accept", true)}
              >
                {t("agentx.acceptAnyway")}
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
  );
}
