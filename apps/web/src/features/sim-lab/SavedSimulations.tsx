/** The Sim Lab's saved simulations: each with its status, the Tables tab's source and its run record. */
import { useId } from "react";
import { useI18n } from "../../i18n/i18n";
import { SavedRunItems } from "../../shell/SavedRunItems";
import { downloadText } from "../timetables/departures";
import { STATIC_VIEWER } from "../../static/mode";
import { CommentBadge } from "../comments/Comments";
import type { ScenariosState } from "../scenarios/useScenarios";
import { isGoing, riderSimulations, type Simulation, type SimulationsApi } from "./api";
import { STATUS_TONE } from "./simLabSteps";

/** Purpose: the list of the project's saved simulations; a click opens one. */
export function SavedSimulations({
  api,
  saved,
  scenarios,
  tablesRun,
  label,
  statusText,
  when,
  openRun,
  message,
  setError,
}: {
  api: SimulationsApi;
  saved: readonly Simulation[];
  scenarios: ScenariosState | null;
  /** The full simulation of the scenario shown whose riders the Tables tab reads; null: none. */
  tablesRun: string | null;
  label: (r: Simulation) => string;
  statusText: (r: Simulation) => string;
  when: (s: string) => string;
  openRun: (id: string) => unknown;
  message: (e: unknown) => string;
  setError: (e: string | null) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  // The full simulations of the scenario shown the Tables tab can read, newest first: one is chosen as the source.
  const sources = scenarios ? riderSimulations(saved, scenarios.shown) : [];
  const chosenSource = scenarios?.list.find((x) => x.id === scenarios.shown)?.source;
  // Any of them but the one the tables read; the newest only to undo a choice (else it is the one, or it saved
  // no riders and choosing it would change nothing).
  const canChoose = (runId: string) =>
    runId !== tablesRun &&
    sources.some((x) => x.id === runId) &&
    (runId !== sources[0]?.id || !!chosenSource);
  return (
    <section aria-labelledby={`${id}-saved`}>
      <h3 id={`${id}-saved`} className="caps">
        {t("simlab.saved")}
      </h3>
      {saved.length === 0 ? (
        <p className="text-xs text-slate-600">{t("simlab.none")}</p>
      ) : (
        <SavedRunItems
          runs={saved}
          viewingId={undefined}
          tone={STATUS_TONE}
          when={when}
          title={(r) => (
            <>
              {label(r)}
              {r.tag && (
                <span className="bidi-name block text-xs font-normal text-slate-600">
                  {t("simlab.tag", { name: r.tag.name })}
                </span>
              )}
            </>
          )}
          badge={(r) => <CommentBadge type="simulation-run" id={r.id} />}
          statusText={statusText}
          open={(r) => void openRun(r.id)}
          after={(r) => (
            <div className="flex flex-wrap gap-x-2">
              <TablesSource
                run={r}
                shown={r.id === tablesRun}
                choose={
                  scenarios?.editable && canChoose(r.id)
                    ? () => scenarios.setSource(scenarios.shown, r.id === sources[0]?.id ? null : r.id)
                    : null
                }
                name={`${label(r)} · ${r.finishedAt ? when(r.finishedAt) : ""}`}
              />
              {!isGoing(r) && api && !STATIC_VIEWER && (
                <button
                  type="button"
                  className="btn mt-1 min-h-9 text-xs"
                  data-run-record={r.id}
                  aria-label={`${t("simlab.runRecord")}: ${label(r)} · ${r.finishedAt ? when(r.finishedAt) : ""}`}
                  onClick={() =>
                    void api.record(r.id).then(
                      (rec) =>
                        downloadText(
                          `run-record-${r.id}.json`,
                          JSON.stringify(rec, null, 2),
                          "application/json",
                        ),
                      (e: unknown) => setError(message(e)),
                    )
                  }
                >
                  {t("simlab.runRecord")}
                </button>
              )}
            </div>
          )}
        />
      )}
    </section>
  );
}

/**
 * Purpose: under a saved simulation, whether the Tables tab reads its riders, or a button that makes it the
 * source of the scenario shown (for a full simulation of that scenario with riders, when the person may change
 * the project).
 */
function TablesSource({
  run,
  shown,
  choose,
  name,
}: {
  run: Simulation;
  shown: boolean;
  choose: (() => void) | null;
  name: string;
}) {
  const { t } = useI18n();
  if (shown)
    return (
      <p className="mt-1 text-xs font-medium text-emerald-800" data-tables-source={run.id}>
        {t("simlab.shownInTables")}
      </p>
    );
  if (!choose) return null;
  return (
    <button
      type="button"
      className="btn mt-1 min-h-9 text-xs"
      aria-label={`${t("simlab.showInTables")}: ${name}`}
      onClick={choose}
    >
      {t("simlab.showInTables")}
    </button>
  );
}
