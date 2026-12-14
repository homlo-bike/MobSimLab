import { useId, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { MAX_SCENARIO_COUNT } from "./model";
import { useScenariosState } from "./useScenarios";

/**
 * Purpose: Project preferences → Scenarios: the project's scenarios in order, each one renamed, moved up or down,
 * archived or deleted, and a new one added, empty or with the objects of another. The last scenario stays.
 */
export function ScenariosSection() {
  const { t } = useI18n();
  const state = useScenariosState();
  const nameId = useId();
  const fromId = useId();
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  if (!state) return null;
  const { list, editable } = state;
  const full = list.length >= MAX_SCENARIO_COUNT;
  const add = () => {
    const id = state.create(name, from || null);
    if (id) {
      setName("");
      setFrom("");
    }
  };
  return (
    <section
      aria-labelledby="pp-scenarios"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
    >
      <h2 id="pp-scenarios" className="caps m-0">
        {t("scn2.title")}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{t("scn2.intro")}</p>
      <ul className="m-0 mt-3 list-none divide-y divide-slate-100 p-0">
        {list.map((s, i) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-2" data-scenario={s.id}>
            <div className="field min-w-40 flex-1">
              <input
                aria-label={t("scn2.nameOf", { name: s.name })}
                defaultValue={s.name}
                key={s.name}
                maxLength={120}
                disabled={!editable}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== s.name) state.rename(s.id, v);
                  else e.target.value = s.name;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </div>
            {s.archived && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                {t("scn2.archived")}
              </span>
            )}
            {editable && (
              <span className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  className="icon-btn h-10! w-10!"
                  aria-label={t("scn2.up")}
                  disabled={i === 0}
                  onClick={() => state.move(s.id, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-btn h-10! w-10!"
                  aria-label={t("scn2.down")}
                  disabled={i === list.length - 1}
                  onClick={() => state.move(s.id, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="min-h-10 px-2 text-blue-700 underline"
                  disabled={!s.archived && list.filter((x) => !x.archived).length <= 1}
                  onClick={() => state.archive(s.id, !s.archived)}
                >
                  {s.archived ? t("scn2.unarchive") : t("scn2.archive")}
                </button>
                <button
                  type="button"
                  className="min-h-10 px-2 text-red-700 underline disabled:text-slate-400"
                  disabled={list.length <= 1}
                  title={list.length <= 1 ? t("scn2.lastOne") : undefined}
                  onClick={() => setDeleting(s.id)}
                >
                  {t("scn.delete")}
                </button>
              </span>
            )}
            {deleting === s.id && (
              <div
                role="alert"
                className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-red-50 p-2 text-sm"
              >
                <span className="flex-1 text-red-900">{t("scn2.deleteConfirm", { name: s.name })}</span>
                <button
                  type="button"
                  className="btn min-h-10"
                  onClick={() => {
                    state.remove(s.id);
                    setDeleting(null);
                  }}
                >
                  {t("scn2.deleteYes")}
                </button>
                <button type="button" className="btn min-h-10" onClick={() => setDeleting(null)}>
                  {t("common.cancel")}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {list.length <= 1 && <p className="mt-1 text-xs text-slate-500">{t("scn2.lastOne")}</p>}
      {editable && (
        <form
          className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <h3 className="w-full font-semibold">{t("scn2.new")}</h3>
          <div className="min-w-48 flex-1">
            <label htmlFor={nameId} className="mb-1.5 block font-semibold">
              {t("reg.name")}
            </label>
            <div className="field">
              <input
                id={nameId}
                value={name}
                maxLength={120}
                placeholder={t("scn.placeholder")}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label htmlFor={fromId} className="mb-1.5 block font-semibold">
              {t("scn2.copyFrom")}
            </label>
            <div className="field">
              <select id={fromId} value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">{t("scn2.copyNone")}</option>
                {list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button type="submit" className="btn btn-pri min-h-10" disabled={!name.trim() || full}>
            {t("scn2.add")}
          </button>
        </form>
      )}
      {!editable && <p className="mt-3 text-sm text-slate-500">{t("prefs.readOnly")}</p>}
    </section>
  );
}
