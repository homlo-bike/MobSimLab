import type { Map as MapLibreMap } from "maplibre-gl";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { type SessionChoice, SessionProject, sessionProjectIds, sessionUnchosen } from "./SessionProject";
import { formatDateTime, tNow, useI18n } from "../i18n/i18n";
import { get, send } from "../session/api";
import { clearScenario, type ScenarioView, showScenario } from "./scenarioLayer";
import { engineErrorText } from "../i18n/engine";
import { Dialog } from "../shell/Dialog";
import { AgentChanges } from "./AgentChanges";
import { agentLabel } from "./agentLabel";
import { ConnectionSettings } from "./ConnectionSettings";
import { AgentOffers } from "./AgentOffers";
import { type Proposal, ProposalsWindow } from "./Proposals";
import { HintButton } from "../shell/HintButton";
import { useOneSection } from "../shell/oneSection";
import { GearIcon, HistoryIcon, InboxIcon, KeyIcon, UnplugIcon } from "../shell/icons";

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
  /** The AI model shown after the name, or null. */
  model: string | null;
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
 * AI agents (ADR-0035): the connected agents and tokens, each with icon buttons for its changes, its settings
 * (name, what it is, projects, limits) and disconnecting; the scenarios agents made (shown on the map with their
 * 15-minute walk catchment), the agents Admins set up for the person to accept, and for Admins the client
 * registration switch. Icon buttons at the top open the agents' proposals and, in its own window, how to connect
 * an MCP app with the form to make a personal access token.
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
  // The one section open under a row: `changes:`, `settings:` or `ask:` and the connection's id, or `client:` and
  // a registered app's id. Any other button closes it.
  const sec = useOneSection();
  // The window open over this one: making a token (with how to connect), or the agents' proposals.
  const [windowOpen, setWindowOpen] = useState<"token" | "proposals" | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  // The projects a new token's session works in, or an account session; chosen on purpose.
  const [tokenProject, setTokenProject] = useState<SessionChoice>([]);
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
  const loadProposals = useCallback(
    () =>
      run(async () =>
        setProposals((await get<{ proposals: Proposal[] }>("/api/agents/proposals")).proposals),
      ),
    [run],
  );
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
  useEffect(() => {
    if (allowed) void loadProposals();
  }, [allowed, loadProposals]);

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

  const disconnect = (c: Connection) => {
    sec.close();
    // Disconnecting takes effect at once and cannot be undone (a new connection is needed).
    void run(async () => {
      await send("DELETE", `/api/agents/connections/${c.id}`, csrfToken);
      await reload();
    });
  };

  const toolbar = allowed && (
    <>
      <HintButton
        label={t("agentx.proposals")}
        icon={<InboxIcon />}
        badge={proposals.length}
        onClick={() => setWindowOpen("proposals")}
      />
      {info && (
        <HintButton
          label={t("agentx.createToken")}
          icon={<KeyIcon />}
          onClick={() => {
            setWindowOpen("token");
            if (tokenFrom === "pat") setNewToken(null);
          }}
        />
      )}
    </>
  );

  return (
    <>
      <Dialog title={t("user.agents")} onClose={close} width="max-w-2xl" actions={toolbar}>
        <div className="space-y-6 text-sm">
          {error && (
            <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-800">
              {error}
            </p>
          )}
          {!allowed && <p>{t("agents.notAllowed")}</p>}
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
                {connections.map((c) => {
                  const open = sec.open?.endsWith(`:${c.id}`) ? sec.open.split(":")[0] : null;
                  return (
                    <li key={c.id} className="border-b border-slate-200 bg-white px-4 py-2 last:border-b-0">
                      <div className="flex min-h-11 items-center gap-2">
                        <strong
                          className="min-w-0 truncate font-semibold"
                          title={agentLabel(c.name, c.model)}
                        >
                          {agentLabel(c.name, c.model)}
                        </strong>
                        <span className="tag bg-slate-100 text-slate-700">
                          {t(c.kind === "pat" ? "agents.kindToken" : "agents.kindApp")}
                        </span>
                        <span className="ms-auto flex items-center">
                          <HintButton
                            label={t("agentx.changes")}
                            icon={<HistoryIcon />}
                            data-section-toggle=""
                            aria-expanded={open === "changes"}
                            onClick={() => sec.toggle(`changes:${c.id}`)}
                          />
                          <HintButton
                            label={t("agentx.settings")}
                            icon={<GearIcon />}
                            data-section-toggle=""
                            aria-expanded={open === "settings"}
                            onClick={() => sec.toggle(`settings:${c.id}`)}
                          />
                          <HintButton
                            label={t("agents.disconnect")}
                            icon={<UnplugIcon />}
                            className="icon-btn text-red-700 hover:bg-red-50"
                            data-section-toggle=""
                            aria-expanded={open === "ask"}
                            onClick={() => sec.toggle(`ask:${c.id}`)}
                          />
                        </span>
                      </div>
                      {open && (
                        <div ref={sec.ref} className="pb-2">
                          {open === "ask" && (
                            <Ask
                              text={t("agents.disconnectConfirm", { name: c.name })}
                              yes={t("agents.disconnect")}
                              onNo={sec.close}
                              onYes={() => disconnect(c)}
                            />
                          )}
                          {open === "changes" && <AgentChanges connectionId={c.id} csrfToken={csrfToken} />}
                          {open === "settings" && (
                            <ConnectionSettings connectionId={c.id} csrfToken={csrfToken} onSaved={reload}>
                              <About connection={c} csrfToken={csrfToken} onRenamed={reload} />
                            </ConnectionSettings>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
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
                      data-section-toggle=""
                      disabled={c.connections > 0}
                      title={c.connections > 0 ? t("agents.clientInUse") : undefined}
                      aria-expanded={sec.open === `client:${c.id}`}
                      onClick={() => sec.toggle(`client:${c.id}`)}
                    >
                      {t("agents.clientDelete")}
                    </button>
                    {sec.open === `client:${c.id}` && (
                      <div ref={sec.ref} className="w-full basis-full">
                        <Ask
                          text={t("agents.clientDeleteConfirm", { name: c.name })}
                          yes={t("agents.clientDelete")}
                          onNo={sec.close}
                          onYes={() => {
                            sec.close();
                            void run(async () => {
                              await send(
                                "DELETE",
                                `/api/agents/clients/${encodeURIComponent(c.id)}`,
                                csrfToken,
                              );
                              await reload();
                            });
                          }}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </Dialog>
      {windowOpen === "token" && info && (
        <Dialog title={t("agentx.createToken")} onClose={() => setWindowOpen(null)} width="max-w-xl">
          <div className="space-y-6 text-sm">
            <section aria-label={t("agents.connect")}>
              <h3 className="caps mb-2">{t("agents.connectTitle")}</h3>
              <p className="mb-2 text-slate-600">{t("agents.connectHelp")}</p>
              <code className="block rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 break-all select-all">
                {info.mcpUrl}
              </code>
            </section>
            <section aria-label={t("agents.pat")}>
              <h3 className="caps mb-2">{t("agents.patTitle")}</h3>
              {newToken && tokenFrom === "pat" && tokenBox(newToken)}
              <form onSubmit={createToken} className="flex flex-col gap-3">
                <input
                  name="name"
                  required
                  maxLength={100}
                  placeholder={t("agents.name")}
                  aria-label={t("agents.name")}
                  className="input w-full"
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {info.scopes.map((s) => (
                    <label key={s.id} className="flex items-center gap-1" title={s.label}>
                      <input type="checkbox" name={`scope-${s.id}`} defaultChecked />
                      {s.id}
                    </label>
                  ))}
                </div>
                <label className="flex items-center gap-2">
                  <input
                    name="days"
                    type="number"
                    min={1}
                    max={365}
                    defaultValue={30}
                    className="input w-24"
                  />
                  {t("agents.days")}
                </label>
                <SessionProject value={tokenProject} onChange={setTokenProject} />
                <div>
                  <button type="submit" className="btn btn-pri" disabled={sessionUnchosen(tokenProject)}>
                    {t("agents.create")}
                  </button>
                </div>
              </form>
            </section>
          </div>
        </Dialog>
      )}
      {windowOpen === "proposals" && (
        <ProposalsWindow
          csrfToken={csrfToken}
          proposals={proposals}
          onDecided={loadProposals}
          onClose={() => setWindowOpen(null)}
        />
      )}
    </>
  );
}

/**
 * The top of a connection's settings: its name, which the person can change, and what it is: an app or a token,
 * its permissions, when it was made and last used, when it expires and what it did last.
 */
function About({
  connection: c,
  csrfToken,
  onRenamed,
}: {
  connection: Connection;
  csrfToken: string;
  onRenamed: () => Promise<void> | void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(c.name);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rename = (e: FormEvent) => {
    e.preventDefault();
    setStatus(null);
    setError(null);
    void (async () => {
      try {
        await send("PATCH", `/api/agents/connections/${c.id}`, csrfToken, { name: name.trim() });
        setStatus(t("agentx.renamed"));
        await onRenamed();
      } catch (x) {
        setError(engineErrorText(x));
      }
    })();
  };
  const facts: [string, string][] = [
    [t("agentx.kind"), t(c.kind === "pat" ? "agents.kindToken" : "agents.kindApp")],
    [t("agentx.scopes"), c.scopes.join(", ")],
    ...(c.projects === null
      ? ([[t("agentx.projects"), t("session.accountBadge")]] as [string, string][])
      : []),
    [t("agentx.created"), when(c.createdAt)],
    [t("agentx.lastUsed"), when(c.lastUsedAt)],
    [t("agentx.expires"), when(c.expiresAt)],
  ];
  if (c.recentActions.length)
    facts.push([t("agentx.recent"), c.recentActions.map((a) => a.tool ?? a.action).join(", ")]);
  return (
    <section aria-label={t("agentx.about")} className="space-y-2">
      <form onSubmit={rename} className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2">
          <span className="font-medium">{t("agents.name")}</span>
          <input
            required
            maxLength={100}
            className="input min-w-0 flex-1"
            value={name}
            onChange={(e) => {
              setStatus(null);
              setName(e.target.value);
            }}
          />
        </label>
        <button type="submit" className="btn" disabled={!name.trim() || name.trim() === c.name}>
          {t("agentx.rename")}
        </button>
        <span role="status">{status}</span>
      </form>
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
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
