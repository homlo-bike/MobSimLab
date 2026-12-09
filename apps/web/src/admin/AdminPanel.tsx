import { type FormEvent, useCallback, useEffect, useState } from "react";
import { formatDateTime, tNow, useI18n } from "../i18n/i18n";
import { get, send } from "../session/api";
import { PluginsAdmin } from "./PluginsAdmin";
import { AgentsAdmin } from "./AgentsAdmin";
import { ApiTokensAdmin } from "./ApiTokensAdmin";
import { engineErrorText } from "../i18n/engine";

export const ROLES = ["owner", "admin", "user", "viewer", "restricted"] as const;
type Role = (typeof ROLES)[number];

/** A row of `GET /api/admin/users`. */
interface UserRow {
  id: string;
  email: string | null;
  displayName: string | null;
  role: Role;
  status: "pending" | "active" | "deleted";
  roleOverride: boolean;
  lastLoginAt: string | null;
  identities: { issuer: string; groups: string[] }[];
}

interface Registration {
  autoRegistration: boolean;
  defaultRole: "user" | "viewer";
  allowedEmailDomains: string[];
  allowedGroups: string[];
}

interface Mapping {
  id: string;
  group: string;
  role: Role;
  issuer: string | null;
}

interface AuditRecord {
  seq: string;
  at: string;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  objectType: string;
  objectId: string | null;
  reason: string | null;
}

type Tab = "users" | "signup" | "agents" | "plugins" | "tokens" | "audit";

/** Purpose: a role's name for the admin lists. */
const roleName = (r: string) => tNow(`admin.role.${r as Role}`);

/**
 * Administration (05 §4): users, sign-up rules with group mappings, agents, plugins and the audit log.
 * Shown to Owners and Admins. Admins are not offered the Owner and Admin roles; the API enforces this too.
 */
export function AdminPanel({
  role,
  userId,
  csrfToken,
  onClose,
}: {
  role: string;
  userId: string;
  csrfToken: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("users");
  const [error, setError] = useState<string | null>(null);
  const offered = role === "owner" ? ROLES : ROLES.filter((r) => r !== "owner" && r !== "admin");
  const run = useCallback(async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(engineErrorText(e));
    }
  }, []);
  const props = { csrfToken, run, offered, userId, actorRole: role };

  return (
    <section
      aria-label={t("admin.title")}
      className="absolute inset-4 z-20 flex flex-col rounded border border-slate-300 bg-white text-sm shadow-lg"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-2">
        <h2 className="font-semibold">{t("admin.title")}</h2>
        <nav role="tablist" className="flex flex-wrap gap-1">
          {(
            [
              ["users", t("admin.users")],
              ["signup", t("admin.signup")],
              ["agents", t("agentAdmin.tab")],
              ["plugins", t("admin.plugins")],
              ["tokens", t("apiTokens.tab")],
              ["audit", t("admin.audit")],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`rounded px-2 py-1 ${tab === id ? "bg-slate-800 text-white" : "hover:bg-slate-100"}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <button type="button" className="ms-auto rounded border border-slate-300 px-2 py-1" onClick={onClose}>
          {t("agents.close")}
        </button>
      </header>
      {error && (
        <p role="alert" className="border-b border-red-200 bg-red-50 px-4 py-1 text-red-800">
          {error}
        </p>
      )}
      <div className="flex-1 overflow-auto p-4">
        {tab === "users" && <Users {...props} />}
        {tab === "signup" && <SignUpRules {...props} />}
        {tab === "agents" && <AgentsAdmin csrfToken={csrfToken} run={run} />}
        {tab === "plugins" && <PluginsAdmin csrfToken={csrfToken} run={run} actorRole={role} />}
        {tab === "tokens" && <ApiTokensAdmin csrfToken={csrfToken} run={run} />}
        {tab === "audit" && <Audit run={run} csrfToken={csrfToken} />}
      </div>
    </section>
  );
}

interface TabProps {
  csrfToken: string;
  run: (f: () => Promise<unknown>) => Promise<void>;
  offered: readonly Role[];
  userId: string;
  actorRole: string;
}

const privileged = (r: Role) => r === "owner" || r === "admin";

function Users({ csrfToken, run, offered, userId, actorRole }: TabProps) {
  const { t } = useI18n();
  const [rows, setRows] = useState<UserRow[]>([]);
  const [q, setQ] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  const load = useCallback(
    () =>
      run(async () => {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        if (showDeleted) params.set("status", "deleted");
        setRows((await get<{ users: UserRow[] }>(`/api/admin/users?${params}`)).users);
      }),
    [run, q, showDeleted],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const act = (f: () => Promise<unknown>) => run(async () => (await f(), await load()));
  const patch = (u: UserRow, body: object) =>
    act(() => send("PATCH", `/api/admin/users/${u.id}`, csrfToken, body));
  const remove = (u: UserRow) => {
    const reason = window.prompt(
      t(u.status === "pending" ? "admin.rejectPrompt" : "admin.deletePrompt", { who: u.email ?? u.id }),
    );
    if (reason === null) return;
    void act(() => send("DELETE", `/api/admin/users/${u.id}`, csrfToken, reason ? { reason } : {}));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <input
          aria-label={t("admin.search")}
          placeholder={t("admin.searchPlaceholder")}
          className="w-64 rounded border border-slate-300 px-2 py-1"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} />
          {t("admin.showDeleted")}
        </label>
      </div>
      <table className="w-full text-start">
        <thead className="text-slate-500">
          <tr>
            <th className="py-1">{t("admin.col.user")}</th>
            <th>{t("admin.col.groups")}</th>
            <th>{t("admin.col.status")}</th>
            <th>{t("admin.col.role")}</th>
            <th title={t("admin.col.pinnedHint")}>{t("admin.col.pinned")}</th>
            <th>{t("admin.col.lastSignIn")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => {
            const self = u.id === userId;
            const locked = self || u.status === "deleted" || (actorRole !== "owner" && privileged(u.role));
            return (
              <tr key={u.id} className="border-t border-slate-100">
                <td className="py-1">
                  {u.displayName ?? t("admin.removed")}
                  <div className="text-slate-500">{u.email}</div>
                </td>
                <td>{u.identities.flatMap((i) => i.groups).join(", ")}</td>
                <td>{t(`admin.status.${u.status}`)}</td>
                <td>
                  <select
                    aria-label={t("admin.roleOf", { who: u.email ?? u.id })}
                    value={u.role}
                    disabled={locked || u.status !== "active"}
                    onChange={(e) => void patch(u, { role: e.target.value })}
                    className="rounded border border-slate-300 px-1"
                  >
                    {(locked ? ROLES : offered).map((r) => (
                      <option key={r} value={r}>
                        {roleName(r)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={t("admin.pinRoleOf", { who: u.email ?? u.id })}
                    checked={u.roleOverride}
                    disabled={locked || u.status !== "active"}
                    onChange={(e) => void patch(u, { roleOverride: e.target.checked })}
                  />
                </td>
                <td>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : t("agents.never")}</td>
                <td className="flex gap-2 py-1">
                  {u.status === "pending" && !locked && (
                    <button
                      type="button"
                      className="rounded bg-slate-800 px-2 text-white"
                      onClick={() =>
                        void act(() => send("POST", `/api/admin/users/${u.id}/approve`, csrfToken, {}))
                      }
                    >
                      {t("admin.approve")}
                    </button>
                  )}
                  {!locked && (
                    <button
                      type="button"
                      className="rounded border border-slate-300 px-2"
                      onClick={() => remove(u)}
                    >
                      {t(u.status === "pending" ? "admin.reject" : "kit.delete")}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="text-slate-500">{t("admin.noUsers")}</p>}
    </div>
  );
}

const lines = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * Sign-up rules and group mappings (Administration → Sign-up rules, and the setup wizard's second step): who may
 * sign up, the role new people get, and the IdP groups that give a role at sign-in.
 */
export function SignUpRules({ csrfToken, run, offered }: Pick<TabProps, "csrfToken" | "run" | "offered">) {
  const { t } = useI18n();
  const [reg, setReg] = useState<Registration | null>(null);
  const [domains, setDomains] = useState("");
  const [groups, setGroups] = useState("");
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [group, setGroup] = useState("");
  /** The rules were saved and not changed since: the form says so next to Save. */
  const [saved, setSaved] = useState(false);
  const [mapRole, setMapRole] = useState<Role>("user");
  const mappable = offered.filter((r) => r !== "owner");

  const load = useCallback(
    () =>
      run(async () => {
        const r = await get<Registration>("/api/admin/registration");
        setReg(r);
        setDomains(r.allowedEmailDomains.join("\n"));
        setGroups(r.allowedGroups.join("\n"));
        setMappings((await get<{ mappings: Mapping[] }>("/api/admin/group-mappings")).mappings);
      }),
    [run],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!reg) return null;

  const save = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    void run(async () => {
      await send("PUT", "/api/admin/registration", csrfToken, {
        ...reg,
        allowedEmailDomains: lines(domains),
        allowedGroups: lines(groups),
      });
      await load();
      setSaved(true);
    });
  };
  const addMapping = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await send("POST", "/api/admin/group-mappings", csrfToken, { group: group.trim(), role: mapRole });
      setGroup("");
      await load();
    });
  };

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <form
        onSubmit={save}
        onChange={() => setSaved(false)}
        className="flex flex-col gap-2"
        aria-label={t("admin.signup")}
      >
        <h3 className="font-semibold">{t("admin.whoMay")}</h3>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={reg.autoRegistration}
            onChange={(e) => setReg({ ...reg, autoRegistration: e.target.checked })}
          />
          {t("admin.auto")}
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.defaultRole")}
          <select
            className="w-40 rounded border border-slate-300 px-1"
            value={reg.defaultRole}
            onChange={(e) => setReg({ ...reg, defaultRole: e.target.value as Registration["defaultRole"] })}
          >
            <option value="viewer">{roleName("viewer")}</option>
            <option value="user">{roleName("user")}</option>
          </select>
        </label>
        <p className="text-slate-500">{t("admin.listsHelp")}</p>
        <label className="flex flex-col gap-1">
          {t("admin.domains")}
          <textarea
            rows={3}
            className="rounded border border-slate-300 px-2 py-1"
            value={domains}
            onChange={(e) => setDomains(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          {t("admin.groups")}
          <textarea
            rows={3}
            className="rounded border border-slate-300 px-2 py-1"
            value={groups}
            onChange={(e) => setGroups(e.target.value)}
          />
        </label>
        <div className="flex items-center gap-3">
          <button type="submit" className="w-24 rounded bg-slate-800 px-2 py-1 text-white">
            {t("admin.save")}
          </button>
          <span role="status" className="text-green-800">
            {saved ? `✓ ${t("prefs.saved")}` : ""}
          </span>
        </div>
      </form>
      <div className="flex flex-col gap-2">
        <h3 className="font-semibold">{t("admin.mappings")}</h3>
        <p className="text-slate-500">{t("admin.mappingsHelp", { restricted: roleName("restricted") })}</p>
        <ul className="flex flex-col gap-1">
          {mappings.map((m) => (
            <li key={m.id} className="flex items-center gap-2">
              <span className="font-mono">{m.group}</span> → {roleName(m.role)}
              {(offered.includes("admin") || m.role !== "admin") && (
                <button
                  type="button"
                  aria-label={t("admin.removeMapping", { group: m.group })}
                  className="rounded border border-slate-300 px-1"
                  onClick={() =>
                    void run(async () => {
                      await send("DELETE", `/api/admin/group-mappings/${m.id}`, csrfToken);
                      await load();
                    })
                  }
                >
                  {t("kit.remove")}
                </button>
              )}
            </li>
          ))}
        </ul>
        <form onSubmit={addMapping} className="flex items-end gap-2" aria-label={t("admin.addMapping")}>
          <label className="flex flex-col gap-1">
            {t("admin.group")}
            <input
              required
              maxLength={200}
              className="rounded border border-slate-300 px-2 py-1"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            {t("admin.col.role")}
            <select
              className="rounded border border-slate-300 px-1 py-1"
              value={mapRole}
              onChange={(e) => setMapRole(e.target.value as Role)}
            >
              {mappable.map((r) => (
                <option key={r} value={r}>
                  {roleName(r)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded bg-slate-800 px-2 py-1 text-white">
            {t("admin.add")}
          </button>
        </form>
      </div>
    </div>
  );
}

/**
 * The server's log level (#340): shown and changed while the server runs. The change holds until the next
 * restart, when the level of MOBSIMLAB_LOG_LEVEL applies again; the hint names that level.
 */
function LogLevel({ run, csrfToken }: { run: TabProps["run"]; csrfToken: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<{ level: string; startLevel: string; levels: string[] } | null>(null);
  useEffect(() => {
    void run(async () => setState(await get("/api/admin/log-level")));
  }, [run]);
  if (!state) return null;
  return (
    <div className="flex flex-col gap-1">
      <label className="flex min-h-10 flex-wrap items-center gap-2">
        <span className="font-medium">{t("admin.logLevel")}</span>
        <select
          className="min-h-9 rounded border border-slate-300 px-2"
          value={state.level}
          aria-describedby="log-level-hint"
          onChange={(e) =>
            void run(async () =>
              setState(await send("PUT", "/api/admin/log-level", csrfToken, { level: e.target.value })),
            )
          }
        >
          {state.levels.map((l) => (
            <option key={l} value={l}>
              {l.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      <p id="log-level-hint" className="text-slate-600">
        {t("admin.logLevelHint", { start: state.startLevel.toUpperCase() })}
      </p>
    </div>
  );
}

function Audit({ run, csrfToken }: { run: TabProps["run"]; csrfToken: string }) {
  const { t } = useI18n();
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [brokenAt, setBrokenAt] = useState<number | null>(null);
  const [more, setMore] = useState(true);

  const load = useCallback(
    (before?: string) =>
      run(async () => {
        const r = await get<{ records: AuditRecord[]; brokenAt: number | null }>(
          `/api/admin/audit?limit=50${before ? `&before=${before}` : ""}`,
        );
        setBrokenAt(r.brokenAt);
        setRecords((prev) => (before ? [...prev, ...r.records] : r.records));
        setMore(r.records.length === 50);
      }),
    [run],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex flex-col gap-3">
      <LogLevel run={run} csrfToken={csrfToken} />
      <p role="status" className={brokenAt === null ? "text-green-800" : "font-semibold text-red-800"}>
        {brokenAt === null ? t("admin.chainOk") : t("admin.chainBroken", { n: brokenAt })}
      </p>
      <table className="w-full text-start">
        <thead className="text-slate-500">
          <tr>
            <th className="py-1">#</th>
            <th>{t("jp.time")}</th>
            <th>{t("admin.col.who")}</th>
            <th>{t("admin.col.action")}</th>
            <th>{t("admin.col.object")}</th>
            <th>{t("admin.col.reason")}</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.seq} className="border-t border-slate-100">
              <td className="py-1">{r.seq}</td>
              <td>{formatDateTime(r.at)}</td>
              <td>{r.actorEmail ?? t(r.actorId ? "admin.removed" : "admin.system")}</td>
              <td className="font-mono">{r.action}</td>
              <td>
                {r.objectType} {r.objectId?.slice(0, 8)}
              </td>
              <td>{r.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {more && records.length > 0 && (
        <button
          type="button"
          className="w-32 rounded border border-slate-300 px-2 py-1"
          onClick={() => void load(records[records.length - 1]?.seq)}
        >
          {t("admin.older")}
        </button>
      )}
    </div>
  );
}
