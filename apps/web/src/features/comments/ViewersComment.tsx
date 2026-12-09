import { useState } from "react";
import { engineErrorText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import type { Project } from "../../projects/api";

/**
 * Purpose: Project preferences: whether the project's Viewers may comment on its objects (write comments and
 * replies, and change a thread's status). Off by default; only Owners change it. Everyone else sees the setting.
 * Inputs: the project, how to change the setting on the server, and what to do with the project it answers.
 * Side effects: the server's setting (audited there).
 */
export function ViewersCommentSetting({
  project,
  onChange,
  onSaved,
}: {
  project: Project;
  onChange: (id: string, allowed: boolean) => Promise<Project>;
  onSaved: (p: Project) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owner = project.myRole === "owner";
  return (
    <section
      aria-labelledby="pp-viewers-comment"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
      data-testid="viewers-comment"
    >
      <h2 id="pp-viewers-comment" className="caps m-0">
        {t("comments.viewersTitle")}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{t("comments.viewersHelp")}</p>
      <label className="mt-3 flex items-center gap-2">
        <input
          type="checkbox"
          checked={!!project.viewersComment}
          disabled={!owner || busy}
          onChange={async (e) => {
            setBusy(true);
            setError(null);
            try {
              onSaved(await onChange(project.id, e.target.checked));
            } catch (x) {
              setError(engineErrorText(x));
            } finally {
              setBusy(false);
            }
          }}
        />
        {t("comments.viewersLabel")}
      </label>
      {!owner && <p className="mt-2 text-sm text-slate-500">{t("comments.viewersOwners")}</p>}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
