import { useEffect, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { get } from "../session/api";

/** The value of the picker: a project id, "account" for an account session, or "" while nothing is chosen. */
export type SessionChoice = string;

/** Purpose: what the API takes for a choice: the project id, null for an account session, undefined unchosen. */
export function sessionProjectId(choice: SessionChoice): string | null | undefined {
  if (choice === "account") return null;
  return choice === "" ? undefined : choice;
}

/**
 * The project an agent session works in, chosen when it is connected (ADR-0035, migration 0035): one of the
 * person's projects, or on purpose an account session, which only lists, creates, copies and opens projects. There
 * is no default, so nobody grants an account session without choosing it.
 * Inputs: the choice, what to do when it changes, and the form field name (for a form that reads it).
 */
export function SessionProject({
  value,
  onChange,
  name,
}: {
  value: SessionChoice;
  onChange: (v: SessionChoice) => void;
  name?: string;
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
  return (
    <label className="block">
      <span className="mb-1 block font-medium">{t("session.project")}</span>
      <select
        name={name}
        required
        className="w-full rounded border border-slate-300 px-2 py-1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid="session-project"
      >
        <option value="" disabled>
          {t("session.choose")}
        </option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        <option value="account">{t("session.account")}</option>
      </select>
      <span className="mt-1 block text-slate-600">{t("session.help")}</span>
    </label>
  );
}
