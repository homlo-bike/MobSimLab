import { useCallback, useEffect, useState } from "react";
import { formatDateTime, hasMessage, useI18n } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import { get, send } from "../session/api";

/** One session of an agent's changes in a project, as the API gives it (ADR-0035, agent extras). */
interface Session {
  sessionId: string;
  projectId: string;
  projectName: string;
  from: string;
  to: string;
  tools: string[];
  parts: { kind: string; saves: number }[];
  undone: boolean;
}

/** A part someone saved after the agent, which an undo or accept would replace. */
export interface PartConflict {
  kind: string;
  version: number | null;
  savedBy: string | null;
  /** For a proposal: the places both the agent and the later saves changed. */
  objects?: string[];
}

/** Purpose: the name people know a saved part by ("railway", "project preferences"), or its kind. */
export function usePartName() {
  const { t } = useI18n();
  return (kind: string) => {
    const key = `drawing.${kind}`;
    return hasMessage(key) ? t(key) : kind;
  };
}

/**
 * What one agent connection changed in the last 30 days, a session per project (saves with no more than 30
 * minutes between them), each with Undo: every part the session changed goes back to what it was before. When
 * someone saved one of those parts after the agent, the undo asks first and offers Undo anyway.
 */
export function AgentChanges({ connectionId, csrfToken }: { connectionId: string; csrfToken: string }) {
  const { t } = useI18n();
  const part = usePartName();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [asked, setAsked] = useState<{ id: string; conflicts: PartConflict[] } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSessions(
        (await get<{ sessions: Session[] }>(`/api/agents/connections/${connectionId}/changes`)).sessions,
      );
    } catch (e) {
      setError(engineErrorText(e));
    }
  }, [connectionId]);
  useEffect(() => {
    void load();
  }, [load]);

  const undo = async (id: string, force: boolean) => {
    setError(null);
    setStatus(null);
    try {
      const r = await send<{ undone: string[]; conflicts: PartConflict[] }>(
        "POST",
        `/api/agents/changes/${id}/undo`,
        csrfToken,
        force ? { force: true } : {},
      );
      if (r.conflicts.length && !force) setAsked({ id, conflicts: r.conflicts });
      else {
        setAsked(null);
        setStatus(t("agentx.undoDone", { parts: r.undone.map(part).join(", ") }));
        await load();
      }
    } catch (e) {
      setError(engineErrorText(e));
    }
  };

  if (!sessions)
    return error ? (
      <p role="alert" className="text-red-800">
        {error}
      </p>
    ) : (
      <p className="text-slate-600">{t("common.loading")}</p>
    );
  return (
    <section
      aria-label={t("agentx.changes")}
      className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3"
    >
      <h4 className="caps">{t("agentx.changes")}</h4>
      {sessions.length === 0 && <p className="text-slate-600">{t("agentx.noChanges")}</p>}
      <ul className="space-y-2">
        {sessions.map((s) => (
          <li key={s.sessionId} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">
                {t("agentx.session", {
                  project: s.projectName,
                  from: formatDateTime(s.from),
                  to: formatDateTime(s.to),
                })}
              </span>
              {s.undone ? (
                <span className="text-slate-500">{t("agentx.undone")}</span>
              ) : (
                <button type="button" className="btn" onClick={() => void undo(s.sessionId, false)}>
                  {t("agentx.undo")}
                </button>
              )}
            </div>
            <div className="text-slate-600">
              {t("agentx.sessionParts", {
                parts: s.parts.map((p) => `${part(p.kind)} (${p.saves})`).join(", "),
              })}
            </div>
            {asked?.id === s.sessionId && (
              <div
                role="alertdialog"
                aria-label={t("agentx.undoAnyway")}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2"
              >
                <span className="min-w-0 flex-1">
                  {t("agentx.undoConflict", { parts: asked.conflicts.map((c) => part(c.kind)).join(", ") })}
                </span>
                <button type="button" autoFocus className="btn" onClick={() => setAsked(null)}>
                  {t("common.cancel")}
                </button>
                <button type="button" className="btn btn-danger" onClick={() => void undo(s.sessionId, true)}>
                  {t("agentx.undoAnyway")}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      <p role="status">{status}</p>
    </section>
  );
}
