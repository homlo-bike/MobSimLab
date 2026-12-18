import { useState } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { type Me, send } from "../session/api";
import { AgentIcon, DocIcon, InfoIcon, PlayIcon, ShieldIcon, UserIcon } from "./icons";
import { anchorOf, Popover } from "./Popover";
import { serverName } from "./serverNames";

/** Purpose: two initials for an avatar, from the display name or e-mail. */
export function initials(name: string | null | undefined): string {
  const words = (name ?? "")
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters =
    words.length > 1 ? `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}` : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

/**
 * The person's round picture: their profile picture from the sign-in provider (Authentik's avatar, for example),
 * or their initials when there is none or it does not load.
 */
export function Avatar({
  name,
  picture,
  className = "h-9 w-9",
  src = "/api/auth/picture",
}: {
  name: string;
  /** The picture's version from `Me` (null: none). */
  picture: string | null | undefined;
  className?: string;
  /** Where the picture is, without its version: one's own by default, or someone's in a project. */
  src?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = picture && failed !== picture;
  return (
    <span className={`avatar overflow-hidden ${className}`} aria-hidden="true">
      {shown ? (
        <img
          src={`${src}?v=${encodeURIComponent(picture)}`}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setFailed(picture)}
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}

export type SettingsSection = "user" | "app" | "server";

/**
 * The account button and its menu: user settings (with the app settings), connected agents, admin settings
 * (Owners and Admins only), the guide, the tour (in a project), About, and sign out.
 */
export function UserMenu({
  me,
  onSettings,
  onAgents,
  onAdmin,
  onGuide,
  onTour,
  onAbout,
  onSignedOut,
}: {
  me: Me;
  onSettings: (s: SettingsSection) => void;
  onAgents: () => void;
  onAdmin: () => void;
  onGuide: () => void;
  /** Starts the project tour; absent outside a project. */
  onTour?: (() => void) | null;
  onAbout: () => void;
  onSignedOut: () => void;
}) {
  const { t } = useI18n();
  const [at, setAt] = useState<ReturnType<typeof anchorOf> | null>(null);
  const user = me.user;
  if (!user) return null;
  const name = user.displayName ? serverName(t, user.displayName) : (user.email ?? "");
  // The desktop app's local mode has one person and no sign-in: no administration of others, no sign out.
  const local = Boolean(me.instance.local);
  const admin = !local && (user.role === "owner" || user.role === "admin");
  const agents =
    me.instance.agents !== false && (user.role === "owner" || user.role === "admin" || user.role === "user");
  const run = (f: () => void) => () => {
    setAt(null);
    f();
  };
  const signOut = async () => {
    const { endSessionUrl } = await send<{ endSessionUrl: string | null }>(
      "POST",
      "/api/auth/logout",
      me.csrfToken ?? "",
    );
    if (endSessionUrl) window.location.assign(endSessionUrl);
    else onSignedOut();
  };
  const sub = "block text-xs font-normal text-slate-500";
  return (
    <>
      <button
        type="button"
        className="shrink-0 rounded-full hover:ring-2 hover:ring-blue-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        aria-label={t("user.menu")}
        title={t("user.menu")}
        aria-haspopup="menu"
        aria-expanded={Boolean(at)}
        data-tour="help"
        onClick={(e) => setAt(at ? null : anchorOf(e.currentTarget))}
      >
        <Avatar name={name} picture={user.picture} className="h-10 w-10" />
      </button>
      {at && (
        <Popover at={at} align="right" label={t("user.menu")} onClose={() => setAt(null)}>
          <div className="flex items-center gap-3 border-b border-slate-200 px-3 pt-2 pb-3">
            <Avatar name={name} picture={user.picture} className="h-11 w-11" />
            <div className="min-w-0">
              <div className="bidi-name truncate font-semibold">{name}</div>
              <div className="truncate text-xs text-slate-500">
                {user.email && user.email !== name ? `${user.email} · ` : ""}
                {t(`role.${user.role}` as MessageKey)}
              </div>
            </div>
          </div>
          <div className="caps px-3 pt-3 pb-1">{t("user.you")}</div>
          <button type="button" role="menuitem" className="menu-item" onClick={run(() => onSettings("user"))}>
            <UserIcon />
            <span>
              {t("user.userSettings")}
              <span className={sub}>{t("user.userSettingsHint")}</span>
            </span>
          </button>
          {agents && (
            <button type="button" role="menuitem" className="menu-item" onClick={run(onAgents)}>
              <AgentIcon />
              {t("user.agents")}
            </button>
          )}
          {admin && (
            <>
              <div className="caps px-3 pt-3 pb-1">{t("user.administration")}</div>
              <button type="button" role="menuitem" className="menu-item" onClick={run(onAdmin)}>
                <ShieldIcon />
                <span>
                  {t("user.adminSettings")}
                  <span className={sub}>{t("user.adminSettingsHint")}</span>
                </span>
              </button>
            </>
          )}
          <div className="caps px-3 pt-3 pb-1">{t("help.menu")}</div>
          <button type="button" role="menuitem" className="menu-item" onClick={run(onGuide)}>
            <DocIcon />
            <span>
              {t("guide.title")}
              <span className={sub}>{t("guide.hint")}</span>
            </span>
          </button>
          {onTour && (
            <button type="button" role="menuitem" className="menu-item" onClick={run(onTour)}>
              <PlayIcon />
              <span>
                {t("help.tour")}
                <span className={sub}>{t("help.tourHint")}</span>
              </span>
            </button>
          )}
          <button type="button" role="menuitem" className="menu-item" onClick={run(onAbout)}>
            <InfoIcon />
            {t("about.title")}
          </button>
          {!local && (
            <>
              <hr className="my-1.5 border-slate-200" />
              <button
                type="button"
                role="menuitem"
                className="menu-item text-red-700"
                onClick={run(() => void signOut())}
              >
                {t("user.signOut")}
              </button>
            </>
          )}
        </Popover>
      )}
    </>
  );
}
