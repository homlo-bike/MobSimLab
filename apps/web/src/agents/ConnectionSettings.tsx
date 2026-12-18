import { type ReactNode, useEffect, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import { get, send } from "../session/api";

type Access = "write" | "propose" | "read" | "none";

/** What the person set for one agent connection, as the API gives it (ADR-0035, agent extras). */
interface Settings {
  /** A session in some projects (each listed in `projects`, and no others), or an account session. */
  session: "account" | "projects";
  defaultAccess: Access;
  projects: { projectId: string; name: string; access: Access }[];
  runsPerDay: number | null;
  computeMinutesPerDay: number | null;
  /** Team names for team mentions in the agents chat, such as tram (migration 0041). */
  teams?: string[];
  /** The AI model shown after the agent's name, such as Gemini, or null (migration 0043). */
  model?: string | null;
  used: { runs: number; computeMinutes: number };
}

interface ProjectRow {
  id: string;
  name: string;
}

const ACCESS: Access[] = ["write", "propose", "read", "none"];
const select = "min-h-9 rounded border border-slate-300 bg-white px-2";

/** Purpose: a whole number from a limit field, or null when it is empty (no limit). */
const limit = (v: string): number | null => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v))));

/**
 * What one agent connection may do (ADR-0035, agent extras): its access to projects (use and change, read only, hidden),
 * with its own setting per project, and its daily limits of runs and worker minutes with what it used in the
 * last 24 hours. The agent never gets more than the person's own role on a project.
 * Inputs: the connection, and what to show above its projects (`children`).
 */
export function ConnectionSettings({
  connectionId,
  csrfToken,
  children,
  onSaved,
}: {
  connectionId: string;
  csrfToken: string;
  /** Called after the settings are saved, so the list shows the new model. */
  onSaved?: () => Promise<void> | void;
  /** What the window shows first in the settings, such as the name and what the connection is. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [s, setS] = useState<Settings | null>(null);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [runs, setRuns] = useState("");
  const [minutes, setMinutes] = useState("");
  const [teams, setTeams] = useState("");
  const [model, setModel] = useState("");
  const [adding, setAdding] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/agents/connections/${connectionId}/settings`;

  const show = (v: Settings) => {
    setS(v);
    setRuns(v.runsPerDay === null ? "" : String(v.runsPerDay));
    setMinutes(v.computeMinutesPerDay === null ? "" : String(v.computeMinutesPerDay));
    setTeams((v.teams ?? []).join(", "));
    setModel(v.model ?? "");
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [v, p] = await Promise.all([
          get<Settings>(url),
          get<{ projects: ProjectRow[] }>("/api/projects").then((r) => r.projects),
        ]);
        if (!live) return;
        show(v);
        setProjects(p);
      } catch (e) {
        if (live) setError(engineErrorText(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [url]);

  if (!s)
    return (
      <div className="mt-2 space-y-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">
        {children}
        {error ? (
          <p role="alert" className="text-red-800">
            {error}
          </p>
        ) : (
          <p className="text-slate-600">{t("common.loading")}</p>
        )}
      </div>
    );

  const change = (next: Partial<Settings>) => {
    setStatus(null);
    setS({ ...s, ...next });
  };
  const bound = s.session === "projects";
  const listed = new Set(s.projects.map((p) => p.projectId));
  const save = async () => {
    setError(null);
    setStatus(null);
    try {
      const v = await send<Settings>("PUT", url, csrfToken, {
        defaultAccess: s.defaultAccess,
        projects: s.projects.map((p) => ({ projectId: p.projectId, access: p.access })),
        runsPerDay: limit(runs),
        computeMinutesPerDay: limit(minutes),
        teams: teams
          .split(/[,\s]+/)
          .map((x) => x.trim().replace(/^@/, ""))
          .filter(Boolean),
        model: model.trim() || null,
      });
      show(v);
      setStatus(t("agentx.saved"));
      await onSaved?.();
    } catch (e) {
      setError(engineErrorText(e));
    }
  };
  const accessSelect = (value: Access, onChange: (a: Access) => void, label: string) => (
    <select
      className={select}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as Access)}
    >
      {ACCESS.map((a) => (
        <option key={a} value={a}>
          {t(`agentx.access.${a}`)}
        </option>
      ))}
    </select>
  );

  return (
    <div className="mt-2 space-y-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3">
      {children}
      <section aria-label={t("agentx.projects")} className="space-y-2">
        <h4 className="caps">{t("agentx.projects")}</h4>
        {/* A projects session lists exactly its own projects, each with a setting; adding or removing one changes
            the projects the session reaches (at least one stays). */}
        <ul className="space-y-1" data-testid={bound ? "bound-projects" : undefined}>
          {s.projects.map((p) => (
            <li key={p.projectId} className="flex flex-wrap items-center gap-2">
              <span className="bidi-name min-w-0 flex-1 truncate">{p.name}</span>
              {accessSelect(
                p.access,
                (a) =>
                  change({
                    projects: s.projects.map((x) => (x.projectId === p.projectId ? { ...x, access: a } : x)),
                  }),
                p.name,
              )}
              <button
                type="button"
                className="btn"
                disabled={bound && s.projects.length <= 1}
                onClick={() => change({ projects: s.projects.filter((x) => x.projectId !== p.projectId) })}
              >
                {t("agentx.remove")}
              </button>
            </li>
          ))}
          {!bound && (
            <li className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">{t("agentx.default")}</span>
              {accessSelect(s.defaultAccess, (a) => change({ defaultAccess: a }), t("agentx.default"))}
            </li>
          )}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={`${select} min-w-0 flex-1`}
            aria-label={t("agentx.addProject")}
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">{t("agentx.addProject")}</option>
            {projects
              .filter((p) => !listed.has(p.id))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
          <button
            type="button"
            className="btn"
            disabled={!adding}
            onClick={() => {
              const p = projects.find((x) => x.id === adding);
              if (!p) return;
              change({
                projects: [
                  ...s.projects,
                  {
                    projectId: p.id,
                    name: p.name,
                    // A session's new project starts as its others did; elsewhere, as the opposite of Other projects.
                    access: bound ? s.defaultAccess : s.defaultAccess === "write" ? "read" : "write",
                  },
                ],
              });
              setAdding("");
            }}
          >
            {t("agentx.add")}
          </button>
        </div>
      </section>
      <section aria-label={t("agentx.limits")} className="space-y-2">
        <h4 className="caps">{t("agentx.limits")}</h4>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            {t("agentx.runsPerDay")}
            <input
              type="number"
              min={0}
              max={10000}
              className="input w-24"
              placeholder={t("agentx.noLimit")}
              value={runs}
              onChange={(e) => {
                setStatus(null);
                setRuns(e.target.value);
              }}
            />
          </label>
          <label className="flex items-center gap-2">
            {t("agentx.computePerDay")}
            <input
              type="number"
              min={0}
              max={100000}
              className="input w-24"
              placeholder={t("agentx.noLimit")}
              value={minutes}
              onChange={(e) => {
                setStatus(null);
                setMinutes(e.target.value);
              }}
            />
          </label>
        </div>
        <p className="text-slate-600">
          {t("agentx.used", { runs: s.used.runs, minutes: s.used.computeMinutes })}
        </p>
      </section>
      <section aria-label={t("agentx.model")} className="space-y-2">
        <h4 className="caps">{t("agentx.model")}</h4>
        <input
          className="input w-full max-w-md"
          aria-label={t("agentx.model")}
          maxLength={40}
          placeholder="Gemini"
          value={model}
          onChange={(e) => {
            setStatus(null);
            setModel(e.target.value);
          }}
        />
      </section>
      <section aria-label={t("agentx.teams")} className="space-y-2">
        <h4 className="caps">{t("agentx.teams")}</h4>
        <p className="text-slate-600">{t("agentx.teamsHelp")}</p>
        <input
          className="input w-full max-w-md"
          aria-label={t("agentx.teams")}
          placeholder="tram, depots"
          value={teams}
          onChange={(e) => {
            setStatus(null);
            setTeams(e.target.value);
          }}
        />
      </section>
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className="btn btn-pri" onClick={() => void save()}>
          {t("agentx.save")}
        </button>
        <span role="status">{status}</span>
      </div>
    </div>
  );
}
