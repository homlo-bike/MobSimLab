import { useEffect, useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import type { AgentRailGuard, Project } from "../../projects/api";

/** Purpose: track ids typed as "1084, 567", or null when one is not a whole number. Empty: none. */
export function parseTrackIds(text: string): number[] | null {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const ids = parts.map(Number);
  return ids.every((n) => Number.isInteger(n) && n >= 0) ? ids : null;
}

/** Purpose: a number typed in a field, null when the field is empty. */
function numberOrNull(text: string): number | null {
  const t = text.trim();
  return t === "" ? null : Number(t);
}

/**
 * Purpose: Project preferences: the guard rules for agents' railway saves (protected tracks, the most one save may
 * move a switch, and the pause after a person's railway save), checked by the server whenever an agent saves the
 * railway directly. Everyone sees the rules; only Owners change them.
 * Inputs: the project, and how to read and set the rules on the server.
 * Side effects: the server's rules (audited there).
 */
export function RailGuardSetting({
  project,
  load,
  save,
}: {
  project: Project;
  load: (id: string) => Promise<AgentRailGuard>;
  save: (id: string, rules: AgentRailGuard) => Promise<AgentRailGuard>;
}) {
  const { t } = useI18n();
  const owner = project.myRole === "owner";
  const [tracks, setTracks] = useState("");
  const [move, setMove] = useState("");
  const [cooldown, setCooldown] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const show = (r: AgentRailGuard) => {
    setTracks(r.protectedTracks.join(", "));
    setMove(r.maxSwitchMoveM === null ? "" : String(r.maxSwitchMoveM));
    setCooldown(r.cooldownMin === null ? "" : String(r.cooldownMin));
  };

  useEffect(() => {
    let live = true;
    load(project.id)
      .then((r) => {
        if (!live) return;
        show(r);
        setLoaded(true);
      })
      .catch((x) => live && setError(engineErrorText(x)));
    return () => {
      live = false;
    };
  }, [load, project.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(false);
    const ids = parseTrackIds(tracks);
    if (!ids) {
      setError(t("railGuard.badTracks"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      show(
        await save(project.id, {
          protectedTracks: ids,
          maxSwitchMoveM: numberOrNull(move),
          cooldownMin: numberOrNull(cooldown),
        }),
      );
      setSaved(true);
    } catch (x) {
      setError(engineErrorText(x));
    } finally {
      setBusy(false);
    }
  };

  const disabled = !owner || busy || !loaded;
  const field = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50";
  return (
    <section
      aria-labelledby="pp-rail-guard"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
      data-testid="rail-guard"
    >
      <h2 id="pp-rail-guard" className="caps m-0">
        {t("railGuard.title")}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{t("railGuard.help")}</p>
      <form onSubmit={submit} className="mt-3 grid gap-4">
        <label className="block text-sm">
          {t("railGuard.tracks")}
          <input
            type="text"
            inputMode="numeric"
            className={field}
            value={tracks}
            disabled={disabled}
            onChange={(e) => setTracks(e.target.value)}
            aria-describedby="pp-rail-guard-tracks"
          />
          <span id="pp-rail-guard-tracks" className="mt-1 block text-slate-500">
            {t("railGuard.tracksHelp")}
          </span>
        </label>
        <label className="block text-sm">
          {t("railGuard.move")}
          <input
            type="number"
            min={1}
            max={100000}
            step="any"
            className={field}
            value={move}
            disabled={disabled}
            onChange={(e) => setMove(e.target.value)}
            aria-describedby="pp-rail-guard-move"
          />
          <span id="pp-rail-guard-move" className="mt-1 block text-slate-500">
            {t("railGuard.moveHelp")}
          </span>
        </label>
        <label className="block text-sm">
          {t("railGuard.cooldown")}
          <input
            type="number"
            min={1}
            max={1440}
            step={1}
            className={field}
            value={cooldown}
            disabled={disabled}
            onChange={(e) => setCooldown(e.target.value)}
            aria-describedby="pp-rail-guard-cooldown"
          />
          <span id="pp-rail-guard-cooldown" className="mt-1 block text-slate-500">
            {t("railGuard.cooldownHelp")}
          </span>
        </label>
        {owner && (
          <div className="flex items-center gap-3">
            <button type="submit" className="btn btn-pri min-h-10" disabled={disabled}>
              {t("prefs.save")}
            </button>
            {saved && (
              <span role="status" className="text-sm text-slate-600">
                {t("railGuard.saved")}
              </span>
            )}
          </div>
        )}
      </form>
      {!owner && <p className="mt-2 text-sm text-slate-500">{t("railGuard.owners")}</p>}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
