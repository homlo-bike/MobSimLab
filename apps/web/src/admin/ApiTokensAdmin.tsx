import { type FormEvent, useCallback, useEffect, useState } from "react";
import { formatDateTime, useI18n } from "../i18n/i18n";
import { get, send } from "../session/api";

/** The permissions a token can have (apps/api/src/iam/api-tokens.ts). */
export const API_PERMISSIONS = [
  "projects:read",
  "projects:write",
  "projects:manage",
  "agents:assign",
  "users:manage",
  "plugins:manage",
  "audit:read",
] as const;
type Permission = (typeof API_PERMISSIONS)[number];

/** A row of `GET /api/admin/api-tokens`. */
interface TokenRow {
  id: string;
  name: string;
  permissions: Permission[];
  allProjects: boolean;
  projects: { id: string; name: string }[];
  createdBy: { id: string; name: string | null; email: string | null };
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  state: "live" | "expired" | "revoked" | "maker_lost";
}

interface ProjectItem {
  id: string;
  name: string;
}

/**
 * Administration → API tokens (docs/api/README.md): Owners and Admins make tokens for scripts, tick what each may
 * do and which projects it reaches, and revoke any token. A new token is shown once.
 */
export function ApiTokensAdmin({
  csrfToken,
  run,
}: {
  csrfToken: string;
  run: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [defaultDays, setDefaultDays] = useState(90);
  const [maxDays, setMaxDays] = useState(365);
  const [picked, setPicked] = useState<Set<Permission>>(new Set());
  const [allProjects, setAllProjects] = useState(true);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(
    () =>
      run(async () => {
        const r = await get<{ tokens: TokenRow[]; defaultDays: number; maxDays: number }>(
          "/api/admin/api-tokens",
        );
        setTokens(r.tokens);
        setDefaultDays(r.defaultDays);
        setMaxDays(r.maxDays);
        const p = await get<{ projects: ProjectItem[] }>("/api/projects");
        setProjects(p.projects.map(({ id, name }) => ({ id, name })));
      }),
    [run],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const toggle = <T,>(set: Set<T>, v: T): Set<T> => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    return next;
  };

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const target = e.currentTarget;
    void run(async () => {
      const r = await send<{ token: string }>("POST", "/api/admin/api-tokens", csrfToken, {
        name: String(form.get("name") ?? ""),
        permissions: API_PERMISSIONS.filter((p) => picked.has(p)),
        projects: allProjects ? "all" : [...chosen],
        expiresInDays: Number(form.get("days")),
      });
      setNewToken(r.token);
      setCopied(false);
      setPicked(new Set());
      setChosen(new Set());
      target.reset();
      await load();
    });
  };

  const revoke = (row: TokenRow) => {
    if (!window.confirm(t("apiTokens.confirmRevoke", { name: row.name }))) return;
    void run(async () => {
      const r = await send<{ tokens: TokenRow[] }>("DELETE", `/api/admin/api-tokens/${row.id}`, csrfToken);
      setTokens(r.tokens);
    });
  };

  const needsProjects = [...picked].some((p) => p.startsWith("projects:"));

  return (
    <div className="flex flex-col gap-4">
      <p>
        {t("apiTokens.intro")}{" "}
        <a className="underline" href="/api/openapi.json" target="_blank" rel="noreferrer">
          {t("apiTokens.reference")}
        </a>
      </p>
      {newToken && (
        <p className="rounded border border-amber-300 bg-amber-50 px-3 py-2">
          {t("agents.copyNow")} <code className="select-all break-all">{newToken}</code>{" "}
          <button
            type="button"
            className="rounded border border-slate-300 px-2 py-0.5"
            onClick={() => {
              // Without clipboard access (plain http, or permission refused) the token stays selectable.
              navigator.clipboard?.writeText(newToken).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            {t("depot.copy")}
          </button>{" "}
          <span role="status">{copied && t("share.copied")}</span>
        </p>
      )}
      <form
        onSubmit={create}
        aria-label={t("apiTokens.new")}
        className="flex flex-col gap-2 rounded border p-3"
      >
        <h3 className="font-semibold">{t("apiTokens.new")}</h3>
        <label className="flex items-center gap-2">
          {t("agents.name")}
          <input name="name" required maxLength={100} className="rounded border border-slate-300 px-2 py-1" />
        </label>
        <fieldset className="flex flex-col gap-1">
          <legend className="font-medium">{t("apiTokens.permissions")}</legend>
          {API_PERMISSIONS.map((p) => (
            <label key={p} className="flex items-center gap-2">
              <input type="checkbox" checked={picked.has(p)} onChange={() => setPicked(toggle(picked, p))} />
              {t(`apiTokens.perm.${p}`)}
            </label>
          ))}
        </fieldset>
        {needsProjects && (
          <fieldset className="flex flex-col gap-1">
            <legend className="font-medium">{t("apiTokens.projects")}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="scope" checked={allProjects} onChange={() => setAllProjects(true)} />
              {t("apiTokens.allProjects")}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="scope"
                checked={!allProjects}
                onChange={() => setAllProjects(false)}
              />
              {t("apiTokens.chosenProjects")}
            </label>
            {!allProjects && (
              <ul className="ms-6 max-h-40 overflow-auto">
                {projects.map((p) => (
                  <li key={p.id}>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={chosen.has(p.id)}
                        onChange={() => setChosen(toggle(chosen, p.id))}
                      />
                      {p.name}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
        )}
        <label className="flex items-center gap-2">
          {t("apiTokens.expiresIn")}
          <input
            name="days"
            type="number"
            min={1}
            max={maxDays}
            defaultValue={defaultDays}
            key={defaultDays}
            className="w-24 rounded border border-slate-300 px-2 py-1"
          />
        </label>
        <button
          type="submit"
          disabled={picked.size === 0}
          className="w-40 rounded bg-slate-800 px-2 py-1 text-white disabled:opacity-50"
        >
          {t("apiTokens.create")}
        </button>
      </form>
      {tokens.length === 0 ? (
        <p>{t("apiTokens.none")}</p>
      ) : (
        <table className="w-full text-start">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1">{t("agents.name")}</th>
              <th>{t("apiTokens.permissions")}</th>
              <th>{t("apiTokens.projects")}</th>
              <th>{t("apiTokens.col.madeBy")}</th>
              <th>{t("apiTokens.col.expires")}</th>
              <th>{t("apiTokens.col.lastUsed")}</th>
              <th>{t("apiTokens.col.state")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {tokens.map((r) => (
              <tr key={r.id} className="border-t border-slate-100 align-top">
                <td className="py-1">{r.name}</td>
                <td>
                  {r.permissions.map((p) => (
                    <div key={p}>{t(`apiTokens.perm.${p}`)}</div>
                  ))}
                </td>
                <td>{r.allProjects ? t("apiTokens.allShort") : r.projects.map((p) => p.name).join(", ")}</td>
                <td>{r.createdBy.name ?? r.createdBy.email}</td>
                <td>{formatDateTime(r.expiresAt)}</td>
                <td>{r.lastUsedAt ? formatDateTime(r.lastUsedAt) : t("apiTokens.never")}</td>
                <td>{t(`apiTokens.state.${r.state}`)}</td>
                <td>
                  {r.state !== "revoked" && (
                    <button
                      type="button"
                      className="rounded border border-slate-300 px-2 py-0.5"
                      onClick={() => revoke(r)}
                    >
                      {t("apiTokens.revoke")}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
