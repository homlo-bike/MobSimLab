import type { Map as MapLibreMap } from "maplibre-gl";
import { type ComponentProps, type ReactNode, useCallback } from "react";
import { type Peer, shapeBounds } from "../collab/live";
import { PeopleBar } from "../collab/PeopleBar";
import type { CommentObjectType } from "../features/comments/api";
import { objectKey } from "../features/comments/Comments";
import { useI18n } from "../i18n/i18n";
import type { PluginTool } from "../plugins/registry";
import type { Project, ProjectsApi } from "../projects/api";
import { COMMENT_KIND } from "../shell/CommentNoticeList";
import { HelpMenu } from "../shell/HelpMenu";
import { BackIcon, HistoryIcon, MenuIcon, RedoIcon, UndoIcon } from "../shell/icons";
import type { Tab } from "../shell/route";
import { TopBar } from "../shell/TopBar";
import type { GisView } from "./GisTools";
import { ProjectName } from "./ProjectName";
import { SaveStatus } from "./SaveStatus";
import type { SimView } from "./SimulatorPanel";
import type { Build } from "./useCreateTools";

/** The modifier key of shortcuts as the keyboard shows it. */
const MOD_KEY =
  typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform) ? "⌘" : "Ctrl+";

/**
 * Purpose: where the others in an open project are, in words, and going there.
 * Inputs: the texts, the project's tabs with their labels, the labels of the commentable objects, the plugin
 * tools in use, the map, and what changes the tab, the Create tool, the Sim Lab view and the GIS view.
 * Output: `peerPlace`, a person's tab, tool or view and what they selected, and `goToPeer`, which opens that tab
 * and tool and fits the map to their selection or the place their agent's tool works on.
 * Side effects: none until `goToPeer` is called.
 */
export function usePeerNavigation({
  t,
  projectTabs,
  tabLabel,
  commentLabels,
  pluginTools,
  map,
  onTab,
  setBuild,
  setSim,
  setGis,
}: {
  t: ReturnType<typeof useI18n>["t"];
  projectTabs: readonly Tab[];
  tabLabel: (x: Tab) => string;
  commentLabels: Map<string, string>;
  pluginTools: PluginTool[];
  map: MapLibreMap | null;
  onTab: (t: Tab) => void;
  setBuild: (b: Build | null) => void;
  setSim: (v: SimView) => void;
  setGis: (v: GisView) => void;
}) {
  // Go to where another person or an agent works: their tab and tool or view, and the map to their selection or to
  // the place the agent's tool works on.
  const goToPeer = (p: Peer) => {
    const w = p.where;
    if (!w) return;
    if ((projectTabs as readonly string[]).includes(w.tab)) onTab(w.tab as Tab);
    if (w.view) {
      if (
        w.tab === "create" &&
        (["street", "rail", "depots"].includes(w.view) || pluginTools.some((x) => x.id === w.view))
      )
        setBuild(w.view);
      else if (w.tab === "simulator" && ["test", "journey"].includes(w.view)) setSim(w.view as SimView);
      else if (w.tab === "gis" && ["streets", "regions", "zones"].includes(w.view)) setGis(w.view as GisView);
    }
    const b = shapeBounds(w.shape);
    if (map && b)
      map.fitBounds(
        [
          [b[0], b[1]],
          [b[2], b[3]],
        ],
        { padding: 80, maxZoom: 16 },
      );
  };

  // Where another person is, in words: the tab and the tool or view in it, and the name of what they selected.
  const peerPlace = useCallback(
    (p: Peer) => {
      const w = p.where;
      if (!w) return { where: "…", selected: null };
      const views: Record<string, string> = {
        street: t("create.street"),
        rail: t("create.rail"),
        depots: t("create.depots"),
        test: t("sim.test"),
        journey: t("sim.journey"),
        road: t("sim.road"),
        calendar: t("calrun.tab"),
        streets: t("gis.streetsView"),
        regions: t("gis.regionsView"),
        zones: t("gis.zonesView"),
      };
      const tabName = projectTabs.includes(w.tab) ? tabLabel(w.tab) : w.tab;
      const viewName = w.view
        ? (views[w.view] ?? pluginTools.find((x) => x.id === w.view)?.label ?? null)
        : null;
      const o = w.object;
      const selectedName = o
        ? (commentLabels.get(objectKey(o.type as CommentObjectType, o.id)) ??
          (o.type in COMMENT_KIND ? t(COMMENT_KIND[o.type as keyof typeof COMMENT_KIND]) : null))
        : null;
      return { where: viewName ? `${tabName} · ${viewName}` : tabName, selected: selectedName };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `tabLabel` follows the language and the tabs
    [t, projectTabs, commentLabels],
  );
  return { goToPeer, peerPlace };
}

/**
 * Purpose: the top bar of an open project: back, the project's name with its role and public tags, the save
 * status, the tabs, and the actions (undo and redo, version history, the people in the project, help, and the
 * side panel's menu button on a phone).
 * Inputs: the app's brand, account menu and links; the project (null while it loads) with what renames it, the
 * person's rights, its drawings and their save state, the connection, the people with where they are, what
 * opens the version history (null when the server keeps none), the tour, the side panel's menu button (null
 * without a side panel), and the tabs.
 * Output: the bar.
 */
export function WorkspaceTopBar({
  brand,
  account,
  onHome,
  onAbout,
  api,
  project,
  onRenamed,
  editable,
  commenter,
  drawings,
  link,
  downSince,
  online,
  changedNote,
  onRefreshSession,
  onHistory,
  people,
  projectId,
  peerPlace,
  onGoToPeer,
  onTour,
  menu,
  tabs,
}: {
  brand: string;
  account: ReactNode;
  onHome: () => void;
  onAbout: () => void;
  api: ProjectsApi;
  project: Project | null;
  onRenamed: (p: Project) => void;
  editable: boolean;
  commenter: boolean;
  drawings: ComponentProps<typeof SaveStatus>["drawings"] & {
    loaded: boolean;
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
    retry: () => void;
  };
  link: ComponentProps<typeof SaveStatus>["link"];
  downSince: ComponentProps<typeof SaveStatus>["downSince"];
  online: boolean;
  changedNote: ComponentProps<typeof SaveStatus>["pulse"];
  onRefreshSession?: () => void;
  onHistory: (() => void) | null;
  people: ComponentProps<typeof PeopleBar>["people"];
  projectId: string;
  peerPlace: ComponentProps<typeof PeopleBar>["place"];
  onGoToPeer: (p: Peer) => void;
  onTour: () => void;
  menu: { label: string; shown: boolean; onToggle: () => void } | null;
  tabs: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <TopBar
      brand={brand}
      short
      onHome={onHome}
      onAbout={onAbout}
      account={account}
      actions={
        project && (
          <>
            {editable && drawings.loaded && (
              <>
                <button
                  type="button"
                  className="icon-btn hidden sm:inline-flex"
                  aria-label={t("undo.undo")}
                  data-hover-label={`${t("undo.undo")} (${MOD_KEY}Z)`}
                  disabled={!drawings.canUndo}
                  onClick={drawings.undo}
                >
                  <UndoIcon />
                </button>
                <button
                  type="button"
                  className="icon-btn hidden sm:inline-flex"
                  aria-label={t("undo.redo")}
                  data-hover-label={`${t("undo.redo")} (${MOD_KEY}⇧Z)`}
                  disabled={!drawings.canRedo}
                  onClick={drawings.redo}
                >
                  <RedoIcon />
                </button>
              </>
            )}
            {drawings.loaded && onHistory && (
              <button
                type="button"
                className="icon-btn"
                aria-label={t("history.title")}
                data-hover-label={t("history.title")}
                onClick={onHistory}
              >
                <HistoryIcon />
              </button>
            )}
            <PeopleBar people={people} projectId={projectId} place={peerPlace} onGo={onGoToPeer} />
            {/* Help is in the account menu; the static viewer has none. */}
            {!account && <HelpMenu onTour={onTour} />}
            {menu && (
              <button
                type="button"
                className="icon-btn md:hidden"
                aria-label={menu.label}
                aria-expanded={menu.shown}
                aria-controls="side-panel"
                onClick={menu.onToggle}
              >
                <MenuIcon />
              </button>
            )}
          </>
        )
      }
    >
      <button type="button" className="icon-btn md:hidden" aria-label={t("project.back")} onClick={onHome}>
        <BackIcon />
      </button>
      {/* The name keeps at least a few letters; the tabs give way first. */}
      <span className="flex min-w-24 shrink items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-slate-700">
        {project && editable ? (
          <ProjectName api={api} project={project} onRenamed={onRenamed} />
        ) : (
          <span className="bidi-name truncate font-medium">{project?.name ?? "…"}</span>
        )}
        {project && !editable && (
          <span className="tag bg-slate-100 text-slate-700">
            {commenter ? t("comments.canComment") : t("project.viewOnly")}
          </span>
        )}
        {project?.visibility === "public" && (
          <span className="tag bg-blue-50 text-blue-800" title={t("project.publicNote")}>
            {t("project.public")}
            <span className="sr-only"> · {t("project.publicNote")}</span>
          </span>
        )}
      </span>
      {project && editable && drawings.loaded && (
        <SaveStatus
          drawings={drawings}
          link={link}
          downSince={downSince}
          online={online}
          pulse={changedNote}
          onRetry={() => {
            onRefreshSession?.();
            drawings.retry();
          }}
        />
      )}
      {tabs}
    </TopBar>
  );
}
