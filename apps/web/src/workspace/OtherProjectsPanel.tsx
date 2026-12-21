import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ALL_SHOWN,
  countsOf,
  LAYER_ELEMENTS,
  type LayerElement,
  MAX_LAYERS,
  type OtherProjectLayer,
  type OtherProjectsDoc,
  takeSnapshot,
} from "../features/other-projects/snapshot";
import { engineErrorText } from "../i18n/engine";
import { useI18n } from "../i18n/i18n";
import type { ProjectLayerRows } from "../map/layerStackContext";
import type { Project, ProjectsApi } from "../projects/api";

/** Largest `other-projects` drawing saved, as JSON text: under the API's limit for one drawing (8 MiB). */
const MAX_DOC_BYTES = 7.5 * 1024 * 1024;

const NO_LAYERS: readonly OtherProjectLayer[] = [];

/** Purpose: the size of a document as the API receives it, bytes. */
const sizeOf = (doc: unknown) => new Blob([JSON.stringify(doc)]).size;

/**
 * Purpose: the other projects shown as read-only layers (#319), for the map's layer list: a row per project with
 * its settings (the elements it shows, when its snapshot was taken, refresh and remove), and under the list a
 * picker to add one of the person's other projects. Only Owners and Editors change them; everyone sees them.
 * Inputs: the projects API, this project's id, the saved `other-projects` drawing and how to save a new one
 * (absent when the person may not edit). Output: the rows for the layer list.
 */
export function useOtherProjectRows({
  api,
  projectId,
  doc,
  onDoc,
}: {
  api: Pick<ProjectsApi, "list" | "get" | "drawings">;
  projectId: string;
  doc: OtherProjectsDoc | null;
  onDoc?: (next: OtherProjectsDoc) => void;
}): ProjectLayerRows {
  const { t, tn, language } = useI18n();
  const layers = doc?.layers ?? NO_LAYERS;
  // The project being snapshotted now (added or refreshed), and the last thing that went wrong, by project
  // (`""` for the picker).
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const latest = useRef({ layers, onDoc });
  latest.current = { layers, onDoc };

  const fail = useCallback((key: string, text: string | null) => {
    setErrors((e) => {
      const next = { ...e };
      if (text) next[key] = text;
      else delete next[key];
      return next;
    });
  }, []);

  /** Purpose: save the layers, unless they would be too large to save. */
  const save = useCallback(
    (next: OtherProjectLayer[], key: string): boolean => {
      const set = latest.current.onDoc;
      if (!set) return false;
      if (sizeOf({ layers: next }) > MAX_DOC_BYTES) {
        fail(key, t("otherProjects.tooLarge"));
        return false;
      }
      set({ layers: next });
      return true;
    },
    [fail, t],
  );

  /** Purpose: take a snapshot of a project the person can open, and add it or put it in place of the old one. */
  const snapshot = useCallback(
    async (pid: string, fallbackName: string) => {
      setBusy(pid);
      const key = latest.current.layers.some((l) => l.projectId === pid) ? pid : "";
      fail(key, null);
      try {
        const [project, drawings] = await Promise.all([api.get(pid), api.drawings(pid)]);
        const shot = await takeSnapshot(drawings);
        const now = latest.current.layers;
        const old = now.find((l) => l.projectId === pid);
        const layer: OtherProjectLayer = {
          projectId: pid,
          name: project.name || fallbackName,
          show: old?.show ?? ALL_SHOWN,
          takenAt: new Date().toISOString(),
          snapshot: shot,
        };
        save(old ? now.map((l) => (l.projectId === pid ? layer : l)) : [...now, layer], key);
      } catch (err) {
        fail(key, t("otherProjects.failed", { name: fallbackName, error: engineErrorText(err) }));
      } finally {
        setBusy(null);
      }
    },
    [api, fail, save, t],
  );

  const setShown = useCallback(
    (pid: string, el: LayerElement, on: boolean) =>
      save(
        latest.current.layers.map((l) => (l.projectId === pid ? { ...l, show: { ...l.show, [el]: on } } : l)),
        pid,
      ),
    [save],
  );
  const remove = useCallback(
    (pid: string) => {
      fail(pid, null);
      save(
        latest.current.layers.filter((l) => l.projectId !== pid),
        pid,
      );
    },
    [fail, save],
  );

  const editable = Boolean(onDoc);
  // The same rows until something in them changes, so the map does not lay out its layers again on every render.
  return useMemo(() => {
    const settings = (pid: string) => {
      const layer = layers.find((l) => l.projectId === pid);
      if (!layer) return null;
      if (layer.unavailable)
        return (
          <div className="flex flex-col gap-1.5 text-xs">
            <p className="m-0 text-slate-600">{t("otherProjects.unavailable")}</p>
            {editable && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-ghost min-h-9"
                  disabled={busy === pid}
                  onClick={() => remove(pid)}
                >
                  {t("otherProjects.remove")}
                </button>
              </div>
            )}
          </div>
        );
      const c = countsOf(layer.snapshot);
      const date = new Date(layer.takenAt).toLocaleString(language, {
        dateStyle: "medium",
        timeStyle: "short",
      });
      return (
        <div className="flex flex-col gap-1.5 text-xs">
          <p className="m-0 text-slate-600">
            {t("otherProjects.snapshot", { date })}{" "}
            {t("otherProjects.counts", {
              lines: tn("otherProjects.count.lines", c.lines),
              stops: tn("otherProjects.count.stops", c.stops),
              stations: tn("otherProjects.count.stations", c.stations),
              depots: tn("otherProjects.count.depots", c.depots),
            })}
          </p>
          <p className="m-0 text-slate-500">{t("otherProjects.readOnly")}</p>
          <fieldset className="m-0 flex flex-col border-0 p-0">
            <legend className="pb-0.5 font-semibold">{t("otherProjects.show")}</legend>
            {LAYER_ELEMENTS.map((el) => (
              <label key={el} className="flex min-h-9 cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-blue-700"
                  checked={layer.show[el]}
                  disabled={!editable}
                  onChange={(e) => setShown(pid, el, e.target.checked)}
                />
                {t(`otherProjects.element.${el}`)}
              </label>
            ))}
          </fieldset>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn min-h-9"
                disabled={busy !== null}
                onClick={() => void snapshot(pid, layer.name)}
              >
                {busy === pid ? t("otherProjects.refreshing") : t("otherProjects.refresh")}
              </button>
              <button
                type="button"
                className="btn btn-ghost min-h-9"
                disabled={busy === pid}
                onClick={() => remove(pid)}
              >
                {t("otherProjects.remove")}
              </button>
            </div>
          )}
          {errors[pid] && (
            <p role="alert" className="m-0 rounded bg-red-50 px-2 py-1 text-red-700">
              {errors[pid]}
            </p>
          )}
        </div>
      );
    };

    const footer = editable ? (
      <AddOtherProject
        api={api}
        projectId={projectId}
        shown={layers}
        busy={busy}
        error={errors[""] ?? null}
        onAdd={(p) => void snapshot(p.id, p.name)}
      />
    ) : null;

    const rows = layers.map((l) => ({ id: l.projectId, name: l.name }));
    return { rows, settings, footer };
  }, [layers, editable, busy, errors, language, t, tn, api, projectId, snapshot, setShown, remove]);
}

/**
 * Purpose: the picker under the layer list: one of the person's other projects (any they can at least view),
 * shown as a read-only layer once its snapshot is taken.
 */
function AddOtherProject({
  api,
  projectId,
  shown,
  busy,
  error,
  onAdd,
}: {
  api: Pick<ProjectsApi, "list">;
  projectId: string;
  shown: readonly OtherProjectLayer[];
  busy: string | null;
  error: string | null;
  onAdd: (p: Pick<Project, "id" | "name">) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pick, setPick] = useState("");

  useEffect(() => {
    if (!open || projects) return;
    let live = true;
    api.list().then(
      (ps) => live && setProjects(ps),
      (err: unknown) => live && setLoadError(engineErrorText(err)),
    );
    return () => {
      live = false;
    };
  }, [open, projects, api]);

  const taken = new Set(shown.map((l) => l.projectId));
  // The person's other projects: every role can view (owner, editor, commenter, viewer).
  const offered = (projects ?? []).filter((p) => p.id !== projectId && !taken.has(p.id) && !p.viaPublic);
  const adding = busy !== null && !taken.has(busy);
  const full = shown.length >= MAX_LAYERS;

  return (
    <div className="mt-1 border-t border-slate-100 pt-2">
      {!open ? (
        <button
          type="button"
          className="btn btn-ghost min-h-9"
          disabled={full}
          onClick={() => setOpen(true)}
          title={full ? t("otherProjects.full", { n: MAX_LAYERS }) : undefined}
        >
          {t("otherProjects.add")}
        </button>
      ) : (
        <form
          className="flex flex-col gap-1.5 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            const p = offered.find((x) => x.id === pick);
            if (!p) return;
            onAdd(p);
            setPick("");
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="font-semibold">{t("otherProjects.pick")}</span>
            <select
              className="input min-h-9! py-0 text-sm"
              value={pick}
              disabled={!projects || adding}
              onChange={(e) => setPick(e.target.value)}
            >
              <option value="">
                {projects
                  ? offered.length
                    ? t("otherProjects.choose")
                    : t("otherProjects.none")
                  : t("otherProjects.loading")}
              </option>
              {offered.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <p className="m-0 text-xs text-slate-500">
            {t("otherProjects.pickHint")} {t("otherProjects.pickPrivate")}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-pri min-h-9" disabled={!pick || adding || full}>
              {adding ? t("otherProjects.adding") : t("otherProjects.addThis")}
            </button>
            <button type="button" className="btn btn-ghost min-h-9" onClick={() => setOpen(false)}>
              {t("otherProjects.close")}
            </button>
          </div>
          {(loadError || error) && (
            <p role="alert" className="m-0 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
              {loadError ?? error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
