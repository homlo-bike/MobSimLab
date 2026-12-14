import { type FormEvent, useCallback, useEffect, useState } from "react";
import { formatDateTime, useI18n } from "../i18n/i18n";
import { agentLabel } from "../agents/agentLabel";
import { get, send } from "../session/api";
import { BulkBar, SelectAll, table, tableBox, thead, tr, useSelection } from "./Bulk";

/** A person as the lists name them. */
interface Person {
  id?: string;
  email: string | null;
  displayName: string | null;
}

/** A row of `GET /api/agents/admin/connections`. */
interface AdminConnection {
  id: string;
  kind: "oauth" | "pat";
  name: string;
  /** The AI model shown after the name, or null. */
  model?: string | null;
  app: string | null;
  user: Person;
  scopes: string[];
  projectCount: number | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  assignedBy: (Person & { group: string | null }) | null;
}

/** A row of `GET /api/agents/admin/assignments`. */
interface Assignment {
  id: string;
  name: string;
  scopes: string[];
  expiresInDays: number;
  user: Person | null;
  group: string | null;
  createdAt: string;
  createdBy: Person;
  accepted: number;
  declined: number;
}

/** A person an agent can be set up for: active, and allowed to use agents. */
interface UserRow extends Person {
  id: string;
  role: string;
  status: string;
}

const AGENT_ROLES = ["owner", "admin", "user"];

/** Purpose: a person's name for the lists: their display name, else their e-mail. */
const who = (p: Person) => p.displayName ?? p.email ?? "?";

/**
 * Administration → Agents (ADR-0035, migration 0037): every connected agent of the instance with the person it belongs
 * to (Admins can tick several and disconnect them at once), and setting up an agent for one person or a sign-in provider group. Setting one up only offers it: each person
 * accepts it in Connected agents, chooses its projects there and alone gets its token, so an agent never does more
 * than its person may.
 */
export function AgentsAdmin({
  csrfToken,
  run,
}: {
  csrfToken: string;
  run: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [connections, setConnections] = useState<AdminConnection[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [scopes, setScopes] = useState<{ id: string; label: string }[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [target, setTarget] = useState<"person" | "group">("person");
  const [done, setDone] = useState<string | null>(null);
  const sel = useSelection(connections.map((c) => c.id));

  const load = useCallback(
    () =>
      run(async () => {
        setConnections(
          (await get<{ connections: AdminConnection[] }>("/api/agents/admin/connections")).connections,
        );
        setAssignments(
          (await get<{ assignments: Assignment[] }>("/api/agents/admin/assignments")).assignments,
        );
      }),
    [run],
  );
  useEffect(() => {
    void load();
    void run(async () => {
      setScopes((await get<{ scopes: { id: string; label: string }[] }>("/api/agents/info")).scopes);
      setUsers(
        (await get<{ users: UserRow[] }>("/api/admin/users?status=active")).users.filter((u) =>
          AGENT_ROLES.includes(u.role),
        ),
      );
      setGroups((await get<{ groups: string[] }>("/api/agents/admin/groups")).groups);
    });
  }, [load, run]);

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const person = String(f.get("person") ?? "");
    const group = String(f.get("group") ?? "").trim();
    setDone(null);
    void run(async () => {
      await send("POST", "/api/agents/admin/assignments", csrfToken, {
        name: String(f.get("name") ?? ""),
        scopes: scopes.map((s) => s.id).filter((id) => f.get(`scope-${id}`) === "on"),
        expiresInDays: Number(f.get("days") ?? 30),
        userId: target === "person" ? person : null,
        group: target === "group" ? group : null,
      });
      const u = users.find((x) => x.id === person);
      setDone(
        target === "group"
          ? t("agentAdmin.createdGroup", { group })
          : t("agentAdmin.created", { who: u ? who(u) : "" }),
      );
      form.reset();
      await load();
    });
  };

  const disconnect = (ids: readonly string[]) =>
    run(async () => {
      for (const id of ids) await send("DELETE", `/api/agents/admin/connections/${id}`, csrfToken);
      sel.clear();
      await load();
    });

  return (
    <div className="flex flex-col gap-6">
      <section aria-label={t("agentAdmin.connectedTitle")} className="flex flex-col gap-2">
        <h3 className="caps">{t("agentAdmin.connectedTitle")}</h3>
        <BulkBar
          count={sel.picked.size}
          action={t("bulk.disconnect")}
          question={t("bulk.disconnectAgents", { count: sel.picked.size })}
          onConfirm={() => void disconnect([...sel.picked])}
        />
        {connections.length === 0 ? (
          <p className="text-slate-500">{t("agentAdmin.noneConnected")}</p>
        ) : (
          <div className={tableBox}>
            <table className={table}>
              <thead className={thead}>
                <tr>
                  <th className="w-10">
                    <SelectAll
                      selectable={connections.map((c) => c.id)}
                      picked={sel.picked}
                      onAll={sel.all}
                    />
                  </th>
                  <th>{t("agentAdmin.colAgent")}</th>
                  <th>{t("agentAdmin.colPerson")}</th>
                  <th>{t("agentAdmin.colProjects")}</th>
                  <th>{t("agentAdmin.colScopes")}</th>
                  <th>{t("agentAdmin.colLastUsed")}</th>
                  <th>{t("agentAdmin.colSetUpBy")}</th>
                </tr>
              </thead>
              <tbody>
                {connections.map((c) => (
                  <tr key={c.id} className={tr} data-testid="admin-agent">
                    <td>
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        aria-label={t("bulk.select", { name: agentLabel(c.name, c.model) })}
                        checked={sel.picked.has(c.id)}
                        onChange={() => sel.toggle(c.id)}
                      />
                    </td>
                    <td>
                      {/* Names come from people and apps: shown as text, never as markup. */}
                      {agentLabel(c.name, c.model)}
                      <div className="text-slate-500">
                        {c.kind === "pat" ? t("agents.kindToken") : (c.app ?? t("agents.kindApp"))}
                      </div>
                    </td>
                    <td>
                      {who(c.user)}
                      {c.user.displayName && <div className="text-slate-500">{c.user.email}</div>}
                    </td>
                    <td>{c.projectCount === null ? t("session.accountBadge") : c.projectCount}</td>
                    <td>{c.scopes.join(", ")}</td>
                    <td>{c.lastUsedAt ? formatDateTime(c.lastUsedAt) : t("agents.never")}</td>
                    <td>
                      {c.assignedBy
                        ? c.assignedBy.group
                          ? t("agentAdmin.byForGroup", { who: who(c.assignedBy), group: c.assignedBy.group })
                          : who(c.assignedBy)
                        : t("agentAdmin.byPerson")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label={t("agentAdmin.createTitle")}>
        <h3 className="caps mb-1">{t("agentAdmin.createTitle")}</h3>
        <p className="mb-2 text-slate-600">{t("agentAdmin.createHelp")}</p>
        {done && (
          <p role="status" className="mb-2 rounded-xl border border-green-300 bg-green-50 px-4 py-2">
            {done}
          </p>
        )}
        <form
          onSubmit={create}
          className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4"
        >
          <input
            name="name"
            required
            maxLength={100}
            placeholder={t("agents.name")}
            aria-label={t("agents.name")}
            className="input w-80 max-w-full"
          />
          <fieldset className="flex flex-wrap gap-3">
            <legend className="sr-only">{t("agentAdmin.colScopes")}</legend>
            {scopes.map((s) => (
              <label key={s.id} className="flex items-center gap-1" title={s.label}>
                <input type="checkbox" name={`scope-${s.id}`} defaultChecked />
                {s.id}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-1">
            {t("agents.days")}
            <input name="days" type="number" min={1} max={365} defaultValue={30} className="input w-24" />
          </label>
          <fieldset className="flex flex-wrap items-center gap-3">
            <legend className="sr-only">{t("agentAdmin.forWhom")}</legend>
            <label className="flex items-center gap-1">
              <input type="radio" checked={target === "person"} onChange={() => setTarget("person")} />
              {t("agentAdmin.forPerson")}
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" checked={target === "group"} onChange={() => setTarget("group")} />
              {t("agentAdmin.forGroup")}
            </label>
            {target === "person" ? (
              <select
                name="person"
                required
                aria-label={t("agentAdmin.forPerson")}
                className="input"
                defaultValue=""
              >
                <option value="" disabled>
                  {t("agentAdmin.choosePerson")}
                </option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName ? `${u.displayName} (${u.email ?? ""})` : (u.email ?? u.id)}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input
                  name="group"
                  required
                  maxLength={200}
                  list="agent-admin-groups"
                  aria-label={t("agentAdmin.forGroup")}
                  placeholder={t("agentAdmin.groupName")}
                  className="input w-64 max-w-full"
                />
                <datalist id="agent-admin-groups">
                  {groups.map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
              </>
            )}
          </fieldset>
          {target === "group" && <p className="text-slate-600">{t("agentAdmin.groupHelp")}</p>}
          <div>
            <button type="submit" className="btn btn-pri" disabled={!scopes.length}>
              {t("agentAdmin.create")}
            </button>
          </div>
        </form>
      </section>

      <section aria-label={t("agentAdmin.setUpTitle")}>
        <h3 className="caps mb-2">{t("agentAdmin.setUpTitle")}</h3>
        {assignments.length === 0 ? (
          <p className="text-slate-500">{t("agentAdmin.noneSetUp")}</p>
        ) : (
          <div className={tableBox}>
            <table className={table}>
              <thead className={thead}>
                <tr>
                  <th>{t("agentAdmin.colAgent")}</th>
                  <th>{t("agentAdmin.colFor")}</th>
                  <th>{t("agentAdmin.colScopes")}</th>
                  <th>{t("agentAdmin.colAnswers")}</th>
                  <th>{t("agentAdmin.colSetUpBy")}</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((a) => (
                  <tr key={a.id} className={tr} data-testid="admin-assignment">
                    <td>
                      {a.name}
                      <div className="text-slate-500">{t("agentAdmin.days", { days: a.expiresInDays })}</div>
                    </td>
                    <td>{a.user ? who(a.user) : t("agentAdmin.group", { group: a.group ?? "" })}</td>
                    <td>{a.scopes.join(", ")}</td>
                    <td>
                      {a.user && a.accepted + a.declined === 0
                        ? t("agentAdmin.waiting")
                        : t("agentAdmin.answers", { accepted: a.accepted, declined: a.declined })}
                    </td>
                    <td>
                      {who(a.createdBy)}
                      <div className="text-slate-500">{formatDateTime(a.createdAt)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
