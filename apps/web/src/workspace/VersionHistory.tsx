import { useCallback, useEffect, useState } from "react";
import { Dialog } from "../shell/Dialog";
import { formatDateTime, useI18n } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import { usePartName } from "../agents/AgentChanges";
import { Ask } from "../shell/Ask";
import { DrawingConflict, type DrawingKind } from "../projects/drawings";
import type { DrawingVersion, DrawingVersions, VersionStats } from "../projects/versions";

/** What the panel needs of the projects API. */
export interface VersionsApi {
  versions(id: string, kind: DrawingKind, before?: number): Promise<DrawingVersions>;
  restoreVersion(
    id: string,
    kind: DrawingKind,
    version: number,
    baseVersion: number | null,
  ): Promise<{ version: number }>;
  deleteOlderVersions(id: string, kind: DrawingKind): Promise<number>;
}

/** What the panel needs of the project's drawings. */
export interface VersionsDrawings {
  /** Save a part's waiting changes now; whether the server has them all. */
  settled(kind: DrawingKind): Promise<boolean>;
  versionOf(kind: DrawingKind): number | null;
  remoteSaved(kind: DrawingKind, version: number, by: string | null): void;
}

/** Purpose: a part's name as a list item ("Railway"), from the name used within a sentence ("railway"). */
const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** Purpose: a change with its sign ("+3", "−12.5"), or nothing when there is none. */
function delta(now: number, before: number | undefined, digits = 0): string {
  if (before === undefined) return "";
  const d = Math.round((now - before) * 10 ** digits) / 10 ** digits;
  if (d === 0) return "";
  const n = Math.abs(d).toLocaleString(undefined, { maximumFractionDigits: digits, numberingSystem: "latn" });
  return ` (${d > 0 ? "+" : "−"}${n})`;
}

/**
 * The project's version history (db/migrations/0046_drawing_versions.sql): for a part (the railway first), every
 * kept version, newest first, with when, who (or which agent) and its counts with the change from the version
 * before. A railway version can be previewed on the map; any older version can be restored, which saves it again
 * as a new version, so a restore can be undone the same way. An Owner can delete every version but the current one.
 */
export function VersionHistory({
  api,
  projectId,
  drawings,
  editable,
  onPreview,
  onClose,
}: {
  api: VersionsApi;
  projectId: string;
  drawings: VersionsDrawings;
  editable: boolean;
  /** Show a railway version on the map (the dialog closes). */
  onPreview: (v: DrawingVersion) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const part = usePartName();
  const [kind, setKind] = useState<DrawingKind>("railway");
  const [data, setData] = useState<DrawingVersions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await api.versions(projectId, kind);
      // A project without a railway opens on a part it has.
      if (!d.versions.length && d.parts.length && !d.parts.some((p) => p.kind === kind)) {
        setKind(d.parts[0]!.kind);
        return;
      }
      setData(d);
    } catch (e) {
      setError(engineErrorText(e));
    }
  }, [api, projectId, kind]);
  useEffect(() => {
    setData(null);
    setAsking(false);
    void load();
  }, [load]);

  const more = async () => {
    if (!data) return;
    try {
      const d = await api.versions(projectId, kind, data.versions.at(-1)?.version);
      setData({ ...data, versions: [...data.versions, ...d.versions], more: d.more });
    } catch (e) {
      setError(engineErrorText(e));
    }
  };

  const restore = async (v: DrawingVersion) => {
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      // The person's own save of the part is in first, so the restore starts from it and not from the one before.
      if (!(await drawings.settled(kind))) {
        setError(t("history.unsaved"));
        return;
      }
      const saved = await api.restoreVersion(projectId, kind, v.version, drawings.versionOf(kind));
      drawings.remoteSaved(kind, saved.version, null);
      setStatus(t("history.restored", { n: v.version, m: saved.version }));
      await load();
    } catch (e) {
      setError(e instanceof DrawingConflict ? t("history.clash") : engineErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const deleteOlder = async () => {
    setAsking(false);
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      const n = await api.deleteOlderVersions(projectId, kind);
      setStatus(t("history.deletedOlder", { n }));
      await load();
    } catch (e) {
      setError(engineErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const who = (v: DrawingVersion) => {
    if (v.agent) return t("history.agent", { name: v.agent.client });
    return v.savedBy?.displayName ?? t("save.someone");
  };
  const counts = (s: VersionStats | null, before: VersionStats | null | undefined) => {
    if (!s) return null;
    const out: string[] = [];
    if (s.stations !== undefined)
      out.push(t("history.stations", { n: s.stations }) + delta(s.stations, before?.stations));
    if (s.tracks !== undefined)
      out.push(t("history.tracks", { n: s.tracks }) + delta(s.tracks, before?.tracks));
    if (s.km !== undefined)
      out.push(
        t("history.km", {
          n: s.km.toLocaleString(undefined, { maximumFractionDigits: 1, numberingSystem: "latn" }),
        }) + delta(s.km, before?.km, 1),
      );
    if (s.lines !== undefined) out.push(t("history.lines", { n: s.lines }) + delta(s.lines, before?.lines));
    return out.join(" · ");
  };

  const parts = data?.parts ?? [];
  return (
    <Dialog title={t("history.title")} subtitle={t("history.kept")} onClose={onClose} width="max-w-2xl">
      {parts.length > 1 && (
        <label className="mb-3 flex items-center gap-2">
          <span>{t("history.part")}</span>
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value as DrawingKind)}>
            {parts.map((p) => (
              <option key={p.kind} value={p.kind}>
                {upperFirst(part(p.kind))}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <p role="alert" className="mb-2 text-red-800">
          {error}
        </p>
      )}
      <p role="status" className="mb-2 text-green-800 empty:hidden">
        {status}
      </p>
      {!data && !error && <p className="text-slate-600">{t("common.loading")}</p>}
      {data && data.versions.length === 0 && <p className="text-slate-600">{t("history.empty")}</p>}
      {data && data.versions.length > 0 && (
        <ul aria-label={part(kind)} className="divide-y divide-slate-200">
          {data.versions.map((v, i) => {
            const current = v.version === data.current;
            const line = counts(v.stats, data.versions[i + 1]?.stats);
            return (
              <li key={v.version} className="flex flex-wrap items-start gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t("history.version", { n: v.version })}</span>
                    {current && <span className="tag bg-blue-50 text-blue-800">{t("history.current")}</span>}
                    <span className="text-slate-600">
                      {formatDateTime(v.savedAt)} · {who(v)}
                    </span>
                  </div>
                  {line && <div className="text-sm text-slate-700">{line}</div>}
                  {v.restoredFrom !== null && (
                    <div className="text-sm text-slate-600">
                      {t("history.restoredFrom", { n: v.restoredFrom })}
                    </div>
                  )}
                </div>
                {kind === "railway" && (
                  <button type="button" className="btn" onClick={() => onPreview(v)}>
                    {t("history.preview")}
                  </button>
                )}
                {editable && !current && (
                  <button type="button" className="btn" disabled={busy} onClick={() => void restore(v)}>
                    {t("history.restore")}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data?.more && (
        <button type="button" className="btn mt-2" onClick={() => void more()}>
          {t("history.more")}
        </button>
      )}
      {data?.canDeleteOlder &&
        data.versions.some((v) => v.version !== (data.current ?? data.versions[0]?.version)) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
            {asking ? (
              <Ask
                text={t("history.deleteOlderAsk")}
                yes={t("history.deleteOlder")}
                onYes={() => void deleteOlder()}
                onNo={() => setAsking(false)}
              />
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => setAsking(true)}
              >
                {t("history.deleteOlder")}
              </button>
            )}
          </div>
        )}
    </Dialog>
  );
}
