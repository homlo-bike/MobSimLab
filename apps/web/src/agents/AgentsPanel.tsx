import type { Map as MapLibreMap } from "maplibre-gl";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { type SessionChoice, SessionProject, sessionProjectIds, sessionUnchosen } from "./SessionProject";
import { formatDateTime, tNow, useI18n } from "../i18n/i18n";
import { get, send } from "../session/api";
import { clearScenario, type ScenarioView, showScenario } from "./scenarioLayer";
import { engineErrorText } from "../i18n/engine";
import { Dialog } from "../shell/Dialog";
import { AgentChanges } from "./AgentChanges";
import { ConnectionSettings } from "./ConnectionSettings";
import { AgentOffers } from "./AgentOffers";
import { Proposals } from "./Proposals";

/** A registered OAuth client, as Admins see it. */
interface AgentClient {
  id: string;
  name: string;
  registeredBy: "dynamic" | "admin";
  connections: number;
}

interface Info {
  mcpUrl: string;
  scopes: { id: string; label: string }[];
}

interface Connection {
  id: string;
  kind: "oauth" | "pat";
  name: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  recentActions: { at: string; action: string; tool: string | null }[];
  /** The projects the session works in, or null for an account session. */
  projects: { id: string; name: string }[] | null;
}

interface ScenarioRow {
  id: string;
  name: string;
  description: string;
  origin: "agent" | "user";
  client_name: string | null;
  version: number;
  updated_at: string;
}

interface Coverage {
  report: { headline: string; covered_share_pct: number; crow_flies_share_pct: number; demand: string };
  layer: object;
}

const when = (s: string | null) => (s ? formatDateTime(s) : tNow("agents.never"));

/**
 * AI agents (ADR-0035): how to connect Claude or another MCP client, the connected agents with their recent
 * actions and a disconnect button, personal access tokens, the scenarios agents made (shown on the map with
 * their 15-minute walk catchment), the agents Admins set up for the person to accept, and for Admins the client
 * registration switch.
 */
export function AgentsPanel({
  role,
  csrfToken,
  map,
  onClose,
}: {
  role: string;
  csrfToken: string;
  map: MapLibreMap | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [info, setInfo] = useState<Info | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioRow[]>([]);
  const [registration, setRegistration] = useState<boolean | null>(null);
  const [clients, setClients] = useState<AgentClient[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  // Where the new token was made: the token form, or accepting an agent an Admin set up.
  const [tokenFrom, setTokenFrom] = useState<"pat" | "offer">("pat");
  const [copied, setCopied] = useState(false);
  // The connection or client whose removal waits for a second click, asked in its own row.
  const [asking, setAsking] = useState<string | null>(null);
  // The connection whose settings (projects, daily limits) are open.
  const [opened, setOpened] = useState<string | null>(null);
  // The projects a new token's session works in, or an account session; chosen on purpose.
  const [tokenProject, setTokenProject] = useState<SessionChoice>([]);
  // The connection whose changes (with undo) are open.
  const [changesOf, setChangesOf] = useState<string | null>(null);
  const [shown, setShown] = useState<{ id: string; coverage: Coverage | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const admin = role === "owner" || role === "admin";
  const allowed = admin || role === "user";
  // The same grouped rows as the settings dialog.
  const group = "overflow-hidden rounded-xl border border-slate-200";
  const row = "flex min-h-13 items-center gap-3 border-b border-slate-200 bg-white px-4 last:border-b-0";

  const run = useCallback(async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(engineErrorText(e));
    }
  }, []);
  const reload = useCallback(
    () =>
      run(async () => {
        setInfo(await get<Info>("/api/agents/info"));
        setConnections((await get<{ connections: Connection[] }>("/api/agents/connections")).connections);
        setScenarios((await get<{ scenarios: ScenarioRow[] }>("/api/agents/scenarios")).scenarios);
        if (admin) {
          setRegistration(
            (await get<{ dynamicRegistration: boolean }>("/api/agents/settings")).dynamicRegistration,
          );
          setClients((await get<{ clients: AgentClient[] }>("/api/agents/clients")).clients);
        }
      }),
    [run, admin],
  );
  useEffect(() => {
    if (allowed) void reload();
  }, [allowed, reload]);

  const createToken = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const scopes = info?.scopes.map((s) => s.id).filter((id) => f.get(`scope-${id}`) === "on") ?? [];
    void run(async () => {
      const r = await send<{ token: string }>("POST", "/api/agents/tokens", csrfToken, {
        name: String(f.get("name") ?? ""),
        scopes,
        expiresInDays: Number(f.get("days") ?? 30),
        projectIds: sessionProjectIds(tokenProject),
      });
      setNewToken(r.token);
      setTokenFrom("pat");
      setCopied(false);
      await reload();
    });
  };

  const show = (id: string) =>
    run(async () => {
      const s = await get<ScenarioView>(`/api/agents/scenarios/${id}`);
      setShown({ id, coverage: null });
      if (map) showScenario(map, s, null);
      const c = await get<Coverage>(`/api/agents/scenarios/${id}/coverage`).catch((e: Error) => {
        setError(tNow("agents.noCoverage", { error: e.message }));
        return null;
      });
      setShown({ id, coverage: c });
      if (map && c) showScenario(map, s, c.layer);
    });

  const close = () => {
    if (map) clearScenario(map);
    onClose();
  };

  /** The token just made, shown once, with a button to copy it. */
  const tokenBox = (token: string) => (
    <p className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
      {t("agents.copyNow")} <code className="select-all break-all">{token}</code>{" "}
      <button
        type="button"
        className="btn"
        onClick={() => {
          // Without clipboard access (plain http, or permission refused) the token stays selectable.
          navigator.clipboard?.writeText(token).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {t("depot.copy")}
      </button>{" "}
      <span role="status">{copied && t("share.copied")}</span>
    </p>
  );

  return (
    <Dialog title={t("user.agents")} onClose={close} width="max-w-2xl">
      <div className="space-y-6 text-sm">
        {error && (
          <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-800">
            {error}
          </p>
        )}
        {!allowed && <p>{t("agents.notAllowed")}</p>}
        {allowed && info && (
          <section aria-label={t("agents.connect")}>
            <h3 className="caps mb-2">{t("agents.connectTitle")}</h3>
            <p className="mb-2 text-slate-600">{t("agents.connectHelp")}</p>
            <code className="block rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 break-all select-all">
              {info.mcpUrl}
            </code>
          </section>
        )}
        {allowed && <Proposals csrfToken={csrfToken} />}
        {allowed && (
          <AgentOffers
            csrfToken={csrfToken}
            run={run}
            onToken={async (token) => {
              setNewToken(token);
              setTokenFrom("offer");
              setCopied(false);
              await reload();
            }}
          />
        )}
        {allowed && newToken && tokenFrom === "offer" && tokenBox(newToken)}
        {allowed && (
          <section aria-label={t("agents.connected")}>
            <h3 className="caps mb-2">{t("agents.connectedTitle")}</h3>
            {connections.length === 0 && <p className="text-slate-600">{t("agents.nothing")}</p>}
            <ul className={connections.length ? group : "hidden"}>
              {connections.map((c) => (
                <li
                  key={c.id}
                  className="space-y-1 border-b border-slate-200 bg-white px-4 py-3 last:border-b-0"
                >
                  <div className="flex items-center gap-2">
                    <strong className="font-semibold">{c.name}</strong>
                    <span className="text-slate-500">
                      {t(c.kind === "pat" ? "agents.kindToken" : "agents.kindApp")}
                    </span>
                    <button
                      type="button"
                      className="btn ms-auto"
                      aria-expanded={changesOf === c.id}
                      onClick={() => setChangesOf(changesOf === c.id ? null : c.id)}
                    >
                      {t("agentx.changes")}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      aria-expanded={opened === c.id}
                      onClick={() => setOpened(opened === c.id ? null : c.id)}
                    >
                      {t("agentx.settings")}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      aria-expanded={asking === c.id}
                      onClick={() => setAsking(asking === c.id ? null : c.id)}
                    >
                      {t("agents.disconnect")}
                    </button>
                  </div>
                  {asking === c.id && (
                    <Ask
                      text={t("agents.disconnectConfirm", { name: c.name })}
                      yes={t("agents.disconnect")}
                      onNo={() => setAsking(null)}
                      // Disconnecting takes effect at once and cannot be undone (a new connection is needed).
                      onYes={() => {
                        setAsking(null);
                        void run(async () => {
                          await send("DELETE", `/api/agents/connections/${c.id}`, csrfToken);
                          await reload();
                        });
                      }}
                    />
                  )}
                  <div className="font-medium" data-testid="connection-project">
                    {c.projects
                      ? t("session.inProject", { projects: c.projects.map((x) => x.name).join(", ") })
                      : t("session.accountBadge")}
                  </div>
                  <div className="text-slate-600">
                    {t("agents.lastUsed", { scopes: c.scopes.join(", "), when: when(c.lastUsedAt) })}
                    {c.expiresAt && t("agents.expires", { when: when(c.expiresAt) })}
                  </div>
                  {opened === c.id && <ConnectionSettings connectionId={c.id} csrfToken={csrfToken} />}
                  {changesOf === c.id && <AgentChanges connectionId={c.id} csrfToken={csrfToken} />}
                  {c.recentActions.length > 0 && (
                    <div className="text-slate-600">
                      {t("agents.recent", {
                        list: c.recentActions.map((a) => a.tool ?? a.action).join(", "),
                      })}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {allowed && info && (
          <section aria-label={t("agents.pat")}>
            <h3 className="caps mb-2">{t("agents.patTitle")}</h3>
            {newToken && tokenFrom === "pat" && tokenBox(newToken)}
            <form onSubmit={createToken} className="flex flex-wrap items-center gap-3">
              <input name="name" required placeholder={t("agents.name")} className="input min-w-0 flex-1" />
              {info.scopes.map((s) => (
                <label key={s.id} className="flex items-center gap-1" title={s.label}>
                  <input type="checkbox" name={`scope-${s.id}`} defaultChecked />
                  {s.id}
                </label>
              ))}
              <label className="flex items-center gap-1">
                {t("agents.days")}
                <input name="days" type="number" min={1} max={365} defaultValue={30} className="input w-20" />
              </label>
              <div className="w-full">
                <SessionProject value={tokenProject} onChange={setTokenProject} />
              </div>
              <button type="submit" className="btn btn-pri" disabled={sessionUnchosen(tokenProject)}>
                {t("agents.create")}
              </button>
            </form>
          </section>
        )}
        {allowed && (
          <section aria-label={t("agents.scenarios")}>
            <h3 className="caps mb-2">{t("agents.scenariosTitle")}</h3>
            {scenarios.length === 0 && <p className="text-slate-600">{t("agents.noScenarios")}</p>}
            <ul className={scenarios.length ? group : "hidden"}>
              {scenarios.map((s) => (
                <li key={s.id} className={`${row} flex-wrap py-2`}>
                  {s.origin === "agent" && (
                    <span className="tag bg-violet-100 text-violet-800" title={s.client_name ?? ""}>
                      {t("agents.agent")}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate" title={s.description}>
                    {s.name} <span className="text-slate-500">v{s.version}</span>
                  </span>
                  <button type="button" className="btn" onClick={() => void show(s.id)}>
                    {t("agents.show")}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      void run(async () => {
                        await send("DELETE", `/api/agents/scenarios/${s.id}`, csrfToken);
                        await reload();
                      })
                    }
                  >
                    {t("kit.delete")}
                  </button>
                </li>
              ))}
            </ul>
            {shown?.coverage && (
              <p className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                {t("agents.coverage", {
                  headline: shown.coverage.report.headline,
                  crow: shown.coverage.report.crow_flies_share_pct,
                  demand: shown.coverage.report.demand,
                })}
              </p>
            )}
          </section>
        )}
        {admin && registration !== null && (
          <section aria-label={t("agents.settings")}>
            <h3 className="caps mb-2">{t("agents.settingsTitle")}</h3>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={registration}
                onChange={(e) =>
                  void run(async () => {
                    const r = await send<{ dynamicRegistration: boolean }>(
                      "PUT",
                      "/api/agents/settings",
                      csrfToken,
                      {
                        dynamicRegistration: e.target.checked,
                      },
                    );
                    setRegistration(r.dynamicRegistration);
                  })
                }
              />
              {t("agents.registration")}
            </label>
            <h4 className="caps mt-4 mb-2">{t("agents.clientsTitle")}</h4>
            {clients.length === 0 && <p className="text-slate-600">{t("agents.noClients")}</p>}
            <ul className={clients.length ? group : "hidden"}>
              {clients.map((c) => (
                <li key={c.id} className={`${row} flex-wrap py-2`}>
                  {/* The name is what the app registered: shown as text, never as markup. */}
                  <span className="min-w-0 flex-1 truncate" title={c.name}>
                    {c.name}
                  </span>
                  <span className="text-slate-500">
                    {t("agents.clientConnections", { count: c.connections })}
                  </span>
                  <button
                    type="button"
                    className="btn"
                    disabled={c.connections > 0}
                    title={c.connections > 0 ? t("agents.clientInUse") : undefined}
                    aria-expanded={asking === c.id}
                    onClick={() => setAsking(asking === c.id ? null : c.id)}
                  >
                    {t("agents.clientDelete")}
                  </button>
                  {asking === c.id && (
                    <Ask
                      text={t("agents.clientDeleteConfirm", { name: c.name })}
                      yes={t("agents.clientDelete")}
                      onNo={() => setAsking(null)}
                      onYes={() => {
                        setAsking(null);
                        void run(async () => {
                          await send("DELETE", `/api/agents/clients/${encodeURIComponent(c.id)}`, csrfToken);
                          await reload();
                        });
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}

/**
 * The question before a removal that cannot be undone, asked in the row it belongs to instead of in the
 * browser's own dialog. Focus starts on "Cancel", so Enter does not remove anything by accident.
 */
function Ask({ text, yes, onYes, onNo }: { text: string; yes: string; onYes: () => void; onNo: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="alertdialog"
      aria-label={text}
      className="mt-1 flex w-full basis-full flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onNo();
      }}
    >
      <span className="min-w-0 flex-1">{text}</span>
      <button type="button" autoFocus className="btn" onClick={onNo}>
        {t("common.cancel")}
      </button>
      <button type="button" className="btn btn-danger" onClick={onYes}>
        {yes}
      </button>
    </div>
  );
}
