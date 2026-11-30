import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { engineErrorText } from "../i18n/engine";
import { useI18n } from "../i18n/i18n";
import type { Project, ProjectsApi } from "../projects/api";

/**
 * The project's name in the top bar, for those who may change the project: click it to rename the project in
 * place. Enter or leaving the field saves, Escape puts the name back. A name the server refuses stays in the
 * field, marked, with the reason as its tooltip.
 */
export function ProjectName({
  api,
  project,
  onRenamed,
}: {
  api: ProjectsApi;
  project: Project;
  onRenamed: (p: Project) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Escape closes the field; the blur that follows must not save.
  const cancelled = useRef(false);

  useEffect(() => {
    if (!editing) return;
    cancelled.current = false;
    input.current?.focus();
    input.current?.select();
  }, [editing]);

  const stop = () => {
    setEditing(false);
    setError(null);
    setValue(project.name);
  };
  const save = async () => {
    if (cancelled.current || busy) return;
    const name = value.trim();
    if (!name || name === project.name) return stop();
    setBusy(true);
    try {
      onRenamed(await api.update(project.id, { name }));
      setEditing(false);
      setError(null);
    } catch (e) {
      setError(engineErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    cancelled.current = true;
    stop();
  };

  if (editing)
    return (
      <form
        className="flex min-w-0"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          ref={input}
          value={value}
          maxLength={200}
          aria-label={t("rename.title")}
          aria-invalid={Boolean(error)}
          title={error ?? undefined}
          disabled={busy}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onBlur={() => void save()}
          onKeyDown={onKey}
          className={`w-[min(48vw,22rem)] min-w-0 rounded bg-transparent font-medium text-slate-900 outline-none ${error ? "ring-2 ring-red-500" : ""}`}
        />
        {error && (
          <span role="alert" className="sr-only">
            {error}
          </span>
        )}
      </form>
    );
  return (
    <button
      type="button"
      className="min-w-0 cursor-text truncate rounded text-start font-medium hover:text-slate-950 hover:underline hover:decoration-dotted hover:underline-offset-4"
      title={t("rename.title")}
      aria-label={`${t("rename.title")}: ${project.name}`}
      onClick={() => {
        setValue(project.name);
        setEditing(true);
      }}
    >
      {project.name}
    </button>
  );
}
