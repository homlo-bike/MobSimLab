import { type FormEvent, useEffect, useState } from "react";
import { LANGUAGES, useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { WEB_LOG_LEVELS, type WebLogLevel } from "../logging/logger";
import { get, type Me, type Preferences, send } from "../session/api";
import { CONSOLE_KINDS } from "./messageConsole";
import { Dialog } from "./Dialog";
import { BackIcon } from "./icons";
import { LanguageList } from "./LanguagePicker";
import type { SettingsSection } from "./UserMenu";
import { serverName } from "./serverNames";
import { largerTargetsOn } from "./coarsePointer";

/** An on/off switch with a visible label; with `about`, a line under the label and the row set in. */
function Toggle({
  label,
  about,
  on,
  onChange,
}: {
  label: string;
  about?: string;
  on: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      className={`flex min-h-13 cursor-pointer items-center gap-3 border-b border-slate-200 bg-white px-4 last:border-b-0 ${about ? "py-1.5 ps-9" : ""}`}
    >
      <span className="flex-1">
        {label}
        {about && <span className="block text-xs text-slate-500">{about}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={() => onChange(!on)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${on ? "bg-blue-700" : "bg-slate-300"}`}
      >
        <span
          className={`absolute top-[3px] h-[22px] w-[22px] rounded-full bg-white shadow transition-all ${on ? "start-[23px]" : "start-[3px]"}`}
        />
      </button>
    </label>
  );
}

/**
 * User settings and app settings (mockup "User and app settings"). Language opens the full picker. Changes save
 * to the account straight away, so they follow the person to other devices.
 */
export function SettingsDialog({
  me,
  section,
  preferences,
  onChange,
  onClose,
}: {
  me: Me;
  section: SettingsSection;
  preferences: Preferences;
  onChange: (patch: Preferences) => void;
  onClose: () => void;
}) {
  const { t, choice, language } = useI18n();
  const [tab, setTab] = useState<SettingsSection>(section);
  const [picking, setPicking] = useState(false);
  const user = me.user;
  if (!user) return null;
  const languageName = LANGUAGES.find((l) => l.tag === language)?.native ?? language;
  // The desktop app on this computer can connect to a MobSimLab server instead (such as one in Docker).
  const local = Boolean(me.instance.local);
  const shown: SettingsSection = tab === "server" && !local ? "app" : tab;
  const group = "overflow-hidden rounded-xl border border-slate-200";
  const row = "flex min-h-13 items-center gap-3 border-b border-slate-200 bg-white px-4 last:border-b-0";

  if (picking)
    return (
      <Dialog title={t("language.title")} onClose={onClose}>
        <button type="button" className="btn btn-ghost -ms-2 mb-3" onClick={() => setPicking(false)}>
          <BackIcon size={18} />
          {t("settings.back")}
        </button>
        <LanguageList />
      </Dialog>
    );

  return (
    <Dialog title={t("settings.title")} onClose={onClose}>
      <div className="seg mb-4" role="tablist" aria-label={t("settings.title")}>
        <button type="button" role="tab" aria-selected={shown === "user"} onClick={() => setTab("user")}>
          {t("user.userSettings")}
        </button>
        <button type="button" role="tab" aria-selected={shown === "app"} onClick={() => setTab("app")}>
          {t("user.appSettings")}
        </button>
        {local && (
          <button
            type="button"
            role="tab"
            aria-selected={shown === "server"}
            onClick={() => setTab("server")}
          >
            {t("settings.serverTab")}
          </button>
        )}
      </div>
      {shown === "server" ? (
        <ServerSettings />
      ) : shown === "user" ? (
        <div role="tabpanel" aria-label={t("user.userSettings")}>
          <div className={group}>
            <div className={row}>
              <span className="flex-1">{t("settings.displayName")}</span>
              <span className="truncate text-slate-500">
                {user.displayName ? serverName(t, user.displayName) : "—"}
              </span>
            </div>
            <div className={row}>
              <span className="flex-1">{t("settings.email")}</span>
              <span className="truncate text-slate-500">{user.email ?? "—"}</span>
            </div>
            <div className={row}>
              <span className="flex-1">{t("settings.role")}</span>
              <span className="text-slate-500">{t(`role.${user.role}` as MessageKey)}</span>
            </div>
            <button
              type="button"
              className={`${row} w-full text-start hover:bg-slate-50`}
              onClick={() => setPicking(true)}
            >
              <span className="flex-1">{t("settings.language")}</span>
              <span className="text-slate-500">
                {choice === "system" ? t("language.fromDevice", { language: languageName }) : languageName}
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ›
              </span>
            </button>
          </div>
          <p className="mx-4 mt-2 text-xs text-slate-500">{t("settings.fromProvider")}</p>
        </div>
      ) : (
        <div role="tabpanel" aria-label={t("user.appSettings")}>
          <div className={`${group} mb-4`}>
            <div className={`${row} flex-wrap py-2`}>
              <span className="flex-1" id="settings-theme">
                {t("settings.theme")}
              </span>
              <div className="seg min-w-60" role="radiogroup" aria-labelledby="settings-theme">
                {(["auto", "light", "dark"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={(preferences.theme ?? "auto") === v}
                    onClick={() => onChange({ theme: v })}
                  >
                    {t(`settings.theme.${v}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className={group}>
            <Toggle
              label={t("settings.largerTargets")}
              on={largerTargetsOn(preferences.largerTargets)}
              onChange={(v) => onChange({ largerTargets: v })}
            />
            <Toggle
              label={t("settings.reduceMotion")}
              on={Boolean(preferences.reduceMotion)}
              onChange={(v) => onChange({ reduceMotion: v })}
            />
            <Toggle
              label={t("settings.existingRailways")}
              on={Boolean(preferences.existingRailways)}
              onChange={(v) => onChange({ existingRailways: v })}
            />
          </div>
          <div className={`${group} mt-4`}>
            <Toggle
              label={t("settings.console")}
              on={preferences.messageConsole !== false}
              onChange={(v) => onChange({ messageConsole: v })}
            />
            {preferences.messageConsole !== false && (
              <div role="group" aria-label={t("settings.consoleKinds")}>
                {CONSOLE_KINDS.map((k) => {
                  const kinds = preferences.consoleKinds ?? CONSOLE_KINDS;
                  return (
                    <Toggle
                      key={k}
                      label={t(`console.kind.${k}`)}
                      about={t(`console.kind.${k}.about`)}
                      on={kinds.includes(k)}
                      onChange={(v) =>
                        onChange({
                          consoleKinds: CONSOLE_KINDS.filter((x) => (x === k ? v : kinds.includes(x))),
                        })
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
          {preferences.messageConsole !== false && (
            <LogSettings
              preferences={preferences}
              onChange={onChange}
              admin={user.role === "owner" || user.role === "admin"}
              csrfToken={me.csrfToken ?? null}
            />
          )}
          <p className="mx-4 mt-2 text-xs text-slate-500">{t("settings.savedToAccount")}</p>
        </div>
      )}
    </Dialog>
  );
}

/**
 * Purpose: the console's log settings: whether it shows the log lines of the server and of the web app (off by
 * default), the web app's log level (saved to the account), and the server's log level, which an administrator
 * changes for the whole server until it restarts (the same setting as in Administration).
 */
function LogSettings({
  preferences,
  onChange,
  admin,
  csrfToken,
}: {
  preferences: Preferences;
  onChange: (patch: Preferences) => void;
  admin: boolean;
  csrfToken: string | null;
}) {
  const { t } = useI18n();
  const on = Boolean(preferences.consoleLogs);
  const [server, setServer] = useState<{ level: string; startLevel: string; levels: string[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!on || !admin) return;
    let live = true;
    get<{ level: string; startLevel: string; levels: string[] }>("/api/admin/log-level").then(
      (r) => live && setServer(r),
      (e: unknown) => live && setFailed(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [on, admin]);
  const setServerLevel = (level: string) => {
    if (!csrfToken) return;
    setFailed(null);
    send<{ level: string; startLevel: string; levels: string[] }>("PUT", "/api/admin/log-level", csrfToken, {
      level,
    }).then(setServer, (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
  };
  const select = "min-h-9 rounded border border-slate-300 bg-white px-2";
  const row =
    "flex min-h-13 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 last:border-b-0";
  return (
    <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
      <Toggle
        label={t("settings.consoleLogs")}
        about={t("settings.consoleLogs.about")}
        on={on}
        onChange={(v) => onChange({ consoleLogs: v })}
      />
      {on && (
        <>
          <label className={row}>
            <span className="flex-1">{t("settings.webLogLevel")}</span>
            <select
              className={select}
              value={preferences.webLogLevel ?? "info"}
              onChange={(e) => onChange({ webLogLevel: e.target.value as WebLogLevel })}
            >
              {WEB_LOG_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <div className={row}>
            {admin ? (
              <label className="flex w-full flex-wrap items-center gap-2">
                <span className="flex-1">{t("admin.logLevel")}</span>
                <select
                  className={select}
                  value={server?.level ?? ""}
                  disabled={!server}
                  aria-describedby="settings-server-log-hint"
                  onChange={(e) => setServerLevel(e.target.value)}
                >
                  {!server && <option value="">…</option>}
                  {(server?.levels ?? []).map((l) => (
                    <option key={l} value={l}>
                      {l.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="flex-1">{t("admin.logLevel")}</span>
            )}
            <p id="settings-server-log-hint" className="w-full text-xs text-slate-500">
              {admin
                ? server
                  ? t("admin.logLevelHint", { start: server.startLevel.toUpperCase() })
                  : ""
                : t("settings.serverLogLevel.adminOnly")}
            </p>
            {failed && (
              <p role="alert" className="w-full text-xs text-red-700">
                {failed}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Address the desktop app answers: it checks the server and asks the person before it switches (desktop/). */
export const DESKTOP_CONNECT_URL = "mobsimlab-desktop://connect";

/**
 * Purpose: the Server tab of the desktop app on this computer: connect the app to a MobSimLab server that runs in
 * the background (for example the Docker setup) instead of the one built into the app.
 * Side effects: hands the address to the desktop app, which checks it and asks before switching.
 */
function ServerSettings() {
  const { t } = useI18n();
  const [url, setUrl] = useState("");
  const connect = (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    // The desktop app catches this address (it opens no window): see desktop/src/main.ts.
    window.open(`${DESKTOP_CONNECT_URL}?server=${encodeURIComponent(url.trim())}`, "_blank");
  };
  return (
    <div role="tabpanel" aria-label={t("settings.serverTab")}>
      <p className="text-slate-700">{t("settings.server.local")}</p>
      <form className="mt-4 flex flex-col gap-2" onSubmit={connect}>
        <label className="text-sm font-medium" htmlFor="settings-server-url">
          {t("settings.server.address")}
        </label>
        <div className="flex flex-wrap gap-2">
          <span className="field min-w-56 flex-1">
            <input
              id="settings-server-url"
              type="url"
              inputMode="url"
              autoComplete="url"
              placeholder="http://localhost:8080"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </span>
          <button type="submit" className="btn btn-pri" disabled={!url.trim()}>
            {t("settings.server.connect")}
          </button>
        </div>
      </form>
      <p className="mt-3 text-xs text-slate-500">{t("settings.server.note")}</p>
    </div>
  );
}
