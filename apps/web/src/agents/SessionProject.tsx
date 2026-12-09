import { useEffect, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { get } from "../session/api";

/** The value of the picker: the ticked project ids, or "account" for an account session. An empty list is unchosen. */
export type SessionChoice = readonly string[] | "account";

/** Purpose: what the API takes for a choice: the project ids, null for an account session, undefined unchosen. */
export function sessionProjectIds(choice: SessionChoice): string[] | null | undefined {
  if (choice === "account") return null;
  return choice.length === 0 ? undefined : [...choice];
}

/** Purpose: whether nothing is chosen yet, so a form keeps its submit button disabled. */
export function sessionUnchosen(choice: SessionChoice): boolean {
  return sessionProjectIds(choice) === undefined;
}

/**
 * The projects an agent session works in, chosen when it is connected (ADR-0035, migration 0035): one or more of the
 * person's projects, or on purpose an account session, which only lists, creates, copies and opens projects. There
 * is no default, so nobody grants a session without choosing what it reaches.
 * Inputs: the choice and what to do when it changes.
 */
export function SessionProject({
  value,
  onChange,
}: {
  value: SessionChoice;
  onChange: (v: SessionChoice) => void;
}) {
  const { t } = useI18n();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    get<{ projects: { id: string; name: string; viaPublic?: boolean }[] }>("/api/projects").then(
      (r) =>
        setProjects((r.projects ?? []).filter((p) => !p.viaPublic).map((p) => ({ id: p.id, name: p.name }))),
      () => setProjects([]),
    );
  }, []);
  const ticked = value === "account" ? [] : value;
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...ticked.filter((x) => x !== id), id] : ticked.filter((x) => x !== id));
  return (
    <fieldset className="block" data-testid="session-project">
      <legend className="mb-1 block font-medium">{t("session.project")}</legend>
      <span className="mb-1 block text-slate-600">{t("session.choose")}</span>
      <div className="max-h-48 overflow-auto rounded border border-slate-300 px-2 py-1">
        {projects.map((p) => (
          <label key={p.id} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={ticked.includes(p.id)}
              onChange={(e) => toggle(p.id, e.target.checked)}
              data-testid="session-project-option"
              value={p.id}
            />
            {p.name}
          </label>
        ))}
        <label className="mt-1 flex items-center gap-2 border-t border-slate-200 pt-1">
          <input
            type="checkbox"
            checked={value === "account"}
            onChange={(e) => onChange(e.target.checked ? "account" : [])}
            data-testid="session-account"
          />
          {t("session.account")}
        </label>
      </div>
      <span className="mt-1 block text-slate-600">{t("session.help")}</span>
      <span className="mt-1 block text-slate-600" data-testid="session-chat-note">
        {t("agentChat.newAgentNote")}
      </span>
    </fieldset>
  );
}
