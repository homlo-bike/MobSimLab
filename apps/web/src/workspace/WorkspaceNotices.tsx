import type { AgentChat } from "../features/agent-chat/chat";
import type { LiveData } from "../geodata/projectData";
import { formatDateTime, useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";
import { runTime } from "../projects/CalcProgress";
import type { DrawingVersion } from "../projects/versions";
import { ConsoleNotice } from "../shell/messageConsole";
import type { Tab } from "../shell/route";
import type { Drawings } from "./useDrawings";

/**
 * Purpose: the workspace's notices that are lines in the message console, with their buttons: someone else saved
 * first, a change that removes most of the railway, an earlier version shown on the map, agents with no summary
 * keeper, drawings that did not load and map data read live. Inputs: the drawings, the version previewed (with
 * why it could not be shown, and going back to the history or closing it), the agents chat, the map data read
 * live (and hiding its note), the open tab and what changes it. Renders nothing of its own.
 */
export function WorkspaceNotices({
  drawings,
  preview,
  agentChat,
  live,
  tab,
  onTab,
}: {
  drawings: Drawings;
  preview: {
    previewed: DrawingVersion | null;
    error: string | null;
    onBack: () => void;
    onClose: () => void;
  };
  agentChat: AgentChat | null;
  live: { note: boolean; data: LiveData; hide: () => void };
  tab: Tab;
  onTab: (t: Tab) => void;
}) {
  const { t } = useI18n();
  const { previewed } = preview;
  return (
    <>
      {drawings.clash && (
        <ConsoleNotice
          id="project.clash"
          kind="warning"
          source={t("tab.label")}
          text={t("save.conflict", {
            who: drawings.clash.by ?? t("save.someone"),
            drawing: t(`drawing.${drawings.clash.kind}` as MessageKey),
          })}
          actions={[
            { label: t("save.keepMine"), run: drawings.keepMine },
            { label: t("save.takeTheirs"), run: drawings.takeTheirs, primary: true },
          ]}
        />
      )}
      {drawings.removal && (
        <ConsoleNotice
          id="project.bigRemoval"
          kind="warning"
          source={t("tab.label")}
          text={t("history.bigRemoval", {
            removed: drawings.removal.before - drawings.removal.after,
            total: drawings.removal.before,
          })}
          actions={[
            { label: t("history.saveAnyway"), run: drawings.saveRemoval },
            { label: t("undo.undo"), run: drawings.undo, primary: true },
          ]}
        />
      )}
      {previewed && (
        <ConsoleNotice
          id="project.versionPreview"
          kind={preview.error ? "error" : "suggestion"}
          source={t("history.title")}
          text={
            preview.error ??
            t("history.previewing", { n: previewed.version, when: formatDateTime(previewed.savedAt) })
          }
          actions={[
            { label: t("history.back"), run: preview.onBack, primary: true },
            { label: t("history.closePreview"), run: preview.onClose },
          ]}
        />
      )}
      {agentChat && agentChat.participants.agents.length > 0 && agentChat.summaryKeptBy === null && (
        <ConsoleNotice
          id="agentChat.noKeeper"
          kind="warning"
          source={t("agentChat.tab")}
          text={t("agentChat.keeper.missing")}
          actions={[{ label: t("agentChat.keeper.choose"), run: () => onTab("preferences"), primary: true }]}
        />
      )}
      {drawings.loadError && (
        <ConsoleNotice
          id="project.loadError"
          kind="error"
          source={t("tab.label")}
          text={t("save.loadFailed", { error: drawings.loadError })}
          actions={[{ label: t("save.retry"), run: drawings.reload }]}
        />
      )}
      {live.note && (
        <ConsoleNotice
          id="project.liveData"
          kind="suggestion"
          source={t("data.title")}
          text={t(live.data.noImport ? "data.liveNoImport" : "data.liveNotice", {
            tiles: live.data.tiles,
            heights: live.data.heights,
          })}
          actions={[
            ...(tab !== "preferences"
              ? [
                  {
                    label: t(live.data.noImport ? "data.startImport" : "data.extendImport"),
                    run: () => onTab("preferences"),
                  },
                ]
              : []),
            { label: t("data.hideLive"), run: live.hide },
          ]}
        />
      )}
    </>
  );
}

/**
 * Purpose: the console's line that the results are out of date, naming the full simulation they came from when
 * there is one, with the way to Sim Lab for editors on another tab. Inputs: whether to show it, when the run
 * shown finished (null: no run), whether the person may edit, the open tab and what changes it.
 */
export function ResultsStaleNotice({
  shown,
  run,
  editable,
  tab,
  onTab,
}: {
  shown: boolean;
  run: { finishedAt: string | null } | null;
  editable: boolean;
  tab: Tab;
  onTab: (t: Tab) => void;
}) {
  const { t } = useI18n();
  if (!shown) return null;
  return (
    <ConsoleNotice
      id="project.resultsStale"
      kind="warning"
      source={t("console.source.results")}
      text={
        run
          ? t("results.changedSinceRun", { when: runTime(run.finishedAt) })
          : t(editable ? "results.staleBarRun" : "results.staleBar")
      }
      actions={
        editable && tab !== "simulator"
          ? [{ label: t("results.openSimLab"), run: () => onTab("simulator"), primary: true }]
          : []
      }
    />
  );
}
