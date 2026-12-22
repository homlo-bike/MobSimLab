import { useEffect, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { STATIC_VIEWER } from "../static/mode";

/** How often an open page asks whether the app was updated, ms; also when the page is shown again. */
const CHECK_EVERY_MS = 5 * 60 * 1000;
/** Fewest ms between two checks, so switching tabs back and forth does not ask each time. */
const MIN_GAP_MS = 60 * 1000;

/**
 * Purpose: the entry script a page's HTML loads (each build names it after its content, such as
 * `/assets/index-3f2a9c.js`). Output: its address, or null when the HTML has none.
 */
export function entryScript(html: string): string | null {
  const tag = /<script\b[^>]*\btype="module"[^>]*>/i.exec(html)?.[0];
  return tag ? (/\bsrc="([^"]+)"/i.exec(tag)?.[1] ?? null) : null;
}

/**
 * Purpose: whether the server now serves a newer build of the app than the one this page runs. An automatic
 * update restarts the app while pages stay open; such a page then fails in odd places (parts of it can no longer be
 * downloaded) until it is reloaded. Asks for the app's page every few minutes and when the page is shown again, and
 * compares its entry script with the one this page loaded. Off in the static viewer and in development and tests.
 */
export function useNewVersion(enabled = import.meta.env.PROD && !STATIC_VIEWER): boolean {
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    if (!enabled || newer) return;
    const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src");
    if (!mine) return;
    let last = 0;
    let live = true;
    const check = async () => {
      if (Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      try {
        const r = await fetch(import.meta.env.BASE_URL || "/", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!r.ok) return;
        const served = entryScript(await r.text());
        if (live && served && served !== mine) setNewer(true);
      } catch {
        // Offline or the server restarting: asked again later.
      }
    };
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    const shown = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [enabled, newer]);
  return newer;
}

/** Shown once the app was updated while this page was open: reload now, or later. */
export function NewVersionBar({ enabled }: { enabled?: boolean }) {
  const { t } = useI18n();
  const newer = useNewVersion(enabled);
  const [later, setLater] = useState(false);
  if (!newer || later) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-[59] flex flex-wrap items-center gap-3 border-t border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950 shadow-md"
    >
      <p className="min-w-48 flex-1">{t("update.ready")}</p>
      <button type="button" className="btn min-h-10" onClick={() => setLater(true)}>
        {t("update.later")}
      </button>
      <button type="button" className="btn btn-pri min-h-10" onClick={() => window.location.reload()}>
        {t("session.reload")}
      </button>
    </div>
  );
}
