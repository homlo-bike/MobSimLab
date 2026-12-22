import { type FormEvent, useCallback, useEffect, useState } from "react";
import { formatInt, useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { get, send } from "../session/api";

/** One limit as `GET /api/admin/data-limits` gives it (apps/api/src/admin/data-limits.service.ts). */
export interface DataLimit {
  key: string;
  unit: "km2" | "MB";
  value: number;
  serverDefault: number;
  env: string;
  overridden: boolean;
  min: number;
  max: number;
}

/** The limits' names, in the order the server lists them; a limit the page does not know shows its key. */
const NAMES: Record<string, MessageKey> = {
  osmMaxAreaKm2: "dl.osmMaxAreaKm2",
  osmPbfMaxMb: "dl.osmPbfMaxMb",
  areaMaxMb: "dl.areaMaxMb",
  demMaxAreaKm2: "dl.demMaxAreaKm2",
  demUploadMaxMb: "dl.demUploadMaxMb",
  populationMaxAreaKm2: "dl.populationMaxAreaKm2",
  populationUploadMb: "dl.populationUploadMb",
  mslabMaxMb: "dl.mslabMaxMb",
};

/**
 * Administration → Data limits: how large a project area, its map data and uploaded files may be. Owners and
 * Admins change them while the server runs; each one starts from the server default (its environment variable).
 * A field left empty, or Use server default, puts the server default back.
 */
export function DataLimitsAdmin({
  csrfToken,
  run,
}: {
  csrfToken: string;
  run: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [limits, setLimits] = useState<DataLimit[] | null>(null);
  /** The fields as typed, by key. */
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  const show = useCallback((list: DataLimit[]) => {
    setLimits(list);
    setDraft(Object.fromEntries(list.map((l) => [l.key, l.overridden ? String(l.value) : ""])));
  }, []);
  useEffect(() => {
    void run(async () => show((await get<{ limits: DataLimit[] }>("/api/admin/data-limits")).limits));
  }, [run, show]);
  if (!limits) return null;

  /** The change to send: a number for a value typed, null for an emptied field, nothing for one not changed. */
  const change: Record<string, number | null> = {};
  for (const l of limits) {
    const typed = (draft[l.key] ?? "").trim();
    if (typed === "") {
      if (l.overridden) change[l.key] = null;
    } else if (Number(typed) !== (l.overridden ? l.value : undefined)) change[l.key] = Number(typed);
  }
  const changed = Object.keys(change).length > 0;

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!changed) return;
    setSaved(false);
    void run(async () => {
      show((await send<{ limits: DataLimit[] }>("PUT", "/api/admin/data-limits", csrfToken, change)).limits);
      setSaved(true);
    });
  };
  const unit = (l: DataLimit) => t(l.unit === "km2" ? "dl.unitKm2" : "dl.unitMb");

  return (
    <form
      onSubmit={save}
      onChange={() => setSaved(false)}
      className="flex flex-col gap-3"
      aria-label={t("dl.tab")}
    >
      <p className="m-0 max-w-3xl text-slate-600">{t("dl.intro")}</p>
      <ul className="m-0 flex list-none flex-col gap-0 overflow-hidden rounded-xl border border-slate-200 p-0">
        {limits.map((l) => {
          const id = `dl-${l.key}`;
          return (
            <li
              key={l.key}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 bg-white px-4 py-3 last:border-b-0"
            >
              <label htmlFor={id} className="min-w-0 flex-1 basis-64 font-medium">
                {NAMES[l.key] ? t(NAMES[l.key]!) : l.key}
              </label>
              <span className="flex items-center gap-2">
                <input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={l.min}
                  max={l.max}
                  step={1}
                  className="input w-36 text-right"
                  placeholder={formatInt(l.serverDefault)}
                  aria-describedby={`${id}-hint`}
                  value={draft[l.key] ?? ""}
                  onChange={(e) => setDraft({ ...draft, [l.key]: e.target.value })}
                />
                <span className="w-10 text-slate-600">{unit(l)}</span>
              </span>
              <span id={`${id}-hint`} className="w-full text-xs text-slate-600">
                {t(l.overridden ? "dl.inForceOwn" : "dl.inForceDefault", {
                  value: formatInt(l.value),
                  unit: unit(l),
                })}{" "}
                {t("dl.serverDefault", { value: formatInt(l.serverDefault), env: l.env })}{" "}
                {t("dl.range", { min: formatInt(l.min), max: formatInt(l.max) })}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="m-0 max-w-3xl text-xs text-slate-600">{t("dl.emptyHint")}</p>
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-pri" disabled={!changed}>
          {t("admin.save")}
        </button>
        <span role="status" className="text-green-800">
          {saved ? `✓ ${t("prefs.saved")}` : ""}
        </span>
      </div>
    </form>
  );
}
