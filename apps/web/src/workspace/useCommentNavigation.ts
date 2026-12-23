import type { Map as MapLibreMap } from "maplibre-gl";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectComment } from "../features/comments/api";
import { type CommentStop, objectKey } from "../features/comments/Comments";
import { commentableObjects } from "../features/comments/CommentsPanel";
import { focusCommentObject } from "../features/comments/focus";
import {
  type CommentNotice,
  type commentNoticesApi,
  openCommentsLater,
  takePendingComments,
  type useCommentNotices,
} from "../features/comments/notices";
import type { DepotsDoc } from "../features/depots/types";
import type { Network } from "../features/railways/types";
import type { SavedStreetLine, StreetLinesDoc } from "../features/street-lines/saved";
import type { useI18n } from "../i18n/i18n";
import type { PluginTool } from "../plugins/registry";
import type { Tab } from "../shell/route";
import type { Build } from "./useCreateTools";

/** Purpose: fly the map to a place, zoomed in to 17 at least, to show a comment's place or a stop. */
function flyClose(map: MapLibreMap, at: [number, number]) {
  map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 17) });
}

/**
 * Purpose: comments and checks chosen in the bell or the message console of an open project: the objects that
 * can carry comments with their labels, the object whose comments show in a dialog, and opening a comment's
 * object, a stop a comment names with "#" or a check in its tab and tool.
 * Inputs: the project's id, the texts, its railway, street lines and depots, the bell's notices (and their API,
 * null without one), what opens another project, the map and whether a map tab is open, the open tab and what
 * changes it, whether the person may edit, the saved street lines with the street tool's open line and what
 * opens one, the tool chooser, and the plugin tools in use.
 * Output: the object whose comments show (with its setter), the commentable objects and their labels, the stops
 * of a service line's comments, what opens a stop, the console's Comments tab, and `reopenCheck` for a check.
 * Side effects: marks the open object's new comments read; flies the map to a comment's place once a map tab is
 * open; switches the tab and the Create tool.
 */
export function useCommentNavigation({
  projectId,
  t,
  railway,
  streetLines,
  depotsDoc,
  noticesApi,
  notices,
  onOpenProject,
  map,
  onMap,
  tab,
  onTab,
  editable,
  savedStreet,
  setBuild,
  switchStreet,
  editedStreet,
  lastStreetLine,
  pluginTools,
  onOpenRuns,
}: {
  projectId: string;
  t: ReturnType<typeof useI18n>["t"];
  railway: Network | null;
  streetLines: StreetLinesDoc | null;
  depotsDoc: DepotsDoc | null;
  noticesApi: ReturnType<typeof commentNoticesApi> | null;
  notices: ReturnType<typeof useCommentNotices>;
  onOpenProject?: (id: string) => void;
  map: MapLibreMap | null;
  onMap: boolean;
  tab: Tab;
  onTab: (t: Tab) => void;
  editable: boolean;
  savedStreet: SavedStreetLine[];
  setBuild: (b: Build | null) => void;
  switchStreet: (i: number | null) => void;
  editedStreet: number | null;
  lastStreetLine: RefObject<string | null>;
  pluginTools: PluginTool[];
  /** Opens the Sim Lab's simulations, where a run's comments are (its page opens the run once it is shown). */
  onOpenRuns?: () => void;
}) {
  // The object whose comments show in a dialog: a notice in the bell was chosen.
  const [commentsOf, setCommentsOf] = useState<{ type: CommentNotice["objectType"]; id: string } | null>(
    null,
  );
  useEffect(() => setCommentsOf(takePendingComments(projectId)), [projectId]);
  // The names of the objects that can carry comments, for the bell's notices and the comments dialog.
  const commentObjects = useMemo(
    () => commentableObjects(t, railway, streetLines, depotsDoc),
    [t, railway, streetLines, depotsDoc],
  );
  const commentLabels = useMemo(
    () => new Map(commentObjects.map((o) => [objectKey(o.type, o.id), o.label])),
    [commentObjects],
  );
  const noticeLabel = useCallback(
    (n: CommentNotice) =>
      n.projectId === projectId ? (commentLabels.get(objectKey(n.objectType, n.objectId)) ?? null) : null,
    [commentLabels, projectId],
  );
  // A chosen notice opens its object's comments, here or in its own project, and is then read.
  const openNotice = useCallback(
    (n: CommentNotice) => {
      if (n.projectId === projectId) setCommentsOf({ type: n.objectType, id: n.objectId });
      else {
        openCommentsLater(n.projectId, n.objectType, n.objectId);
        onOpenProject?.(n.projectId);
      }
    },
    [projectId, onOpenProject],
  );
  // The new comments for the console's Comments tab (App settings), where comments can be followed.
  // The stops a rail or street service line's comments can name with "#": the line's stations, or its stops.
  const lineStops = useCallback(
    (type: CommentNotice["objectType"], id: string): CommentStop[] | null => {
      if (type === "service-line") {
        const line = railway?.lines?.find((l) => l.id === id);
        if (!line) return null;
        return [...new Set(line.stations)].flatMap((sid) => {
          const st = railway?.stations.find((x) => x.id === sid);
          return st ? [{ name: st.name?.trim() || t("rail.stationN", { id: sid }), station: sid }] : [];
        });
      }
      if (type === "street-line") {
        const line = streetLines?.lines.find((l) => l.id === id);
        if (!line) return null;
        let n = 0;
        return line.points.flatMap((p) =>
          p.kind === "via" ? [] : [{ name: p.name?.trim() || t("comments.stopN", { n: ++n }), at: p.lonlat }],
        );
      }
      return null;
    },
    [railway, streetLines, t],
  );
  const openStopRef = useRef<((st: CommentStop) => void) | null>(null);
  // Choosing a thread there shows its object (openComment, set further down once the tools' state is known).
  const openCommentRef = useRef<((c: ProjectComment) => void) | null>(null);
  const consoleComments = noticesApi
    ? {
        notices,
        onOpenNotice: openNotice,
        objectLabel: noticeLabel,
        projectId,
        labelOf: (type: CommentNotice["objectType"], id: string) =>
          commentLabels.get(objectKey(type, id)) ?? null,
        onOpenObject: (c: ProjectComment) => openCommentRef.current?.(c),
      }
    : undefined;
  // While an object's comments are open, its new comments count as read.
  const { comments: noticeList, markRead } = notices;
  useEffect(() => {
    if (!commentsOf) return;
    const ids = noticeList
      .filter(
        (n) => n.projectId === projectId && n.objectType === commentsOf.type && n.objectId === commentsOf.id,
      )
      .map((n) => n.id);
    if (ids.length) markRead({ ids });
  }, [commentsOf, noticeList, markRead, projectId]);
  // Where the map flies once a map tab is open, for a comment with a place of its own (a map pin, a street).
  const flyLater = useRef<[number, number] | null>(null);
  useEffect(() => {
    const at = flyLater.current;
    if (!at || !map || !onMap) return;
    flyLater.current = null;
    flyClose(map, at);
  }, [map, onMap, tab]);
  // The map tab a link to a place (a comment's place, a #stop) opens when no map shows: Create for people who may
  // edit, GIS for the others.
  const placeTab: Tab = editable ? "create" : "gis";
  /**
   * Purpose: show the object of a comment chosen in the console's Comments tab: the Create tab with the object's
   * edit tool, the object selected and the map on it. A comment with a place of its own (`at`) flies the map
   * there. People who cannot edit get the object's comments in a window instead.
   */
  openCommentRef.current = (c: ProjectComment) => {
    const type = c.objectType;
    const id = c.objectId;
    const at = c.at;
    // A simulation run's threads are on its page in the Sim Lab, for everyone who can open the project.
    if (type === "simulation-run") {
      setCommentsOf(null);
      onOpenRuns?.();
      focusCommentObject(type, id);
      return;
    }
    if (at) {
      flyLater.current = at;
      if (onMap && map) {
        flyLater.current = null;
        flyClose(map, at);
      } else if (!onMap) onTab(placeTab);
      focusCommentObject(type, id);
      return;
    }
    if (!editable) return setCommentsOf({ type, id });
    if (tab !== "create") onTab("create");
    if (type === "street-line") {
      const i = savedStreet.findIndex((l) => l.id === id);
      setBuild("street");
      // Opening the line brings the map onto it.
      if (i >= 0) switchStreet(i);
      return;
    }
    setBuild(type === "depot" ? "depots" : "rail");
    focusCommentObject(type, id);
  };
  /**
   * Purpose: show a stop a service line's comment names with "#": a street stop on the map, a station selected in
   * the railway tool (for people who may open it).
   */
  openStopRef.current = (st: CommentStop) => {
    if (st.at) {
      setCommentsOf(null);
      // A map tab whose map is still loading flies once it is ready, without changing the tab.
      flyLater.current = st.at;
      if (onMap && map) {
        flyLater.current = null;
        flyClose(map, st.at);
      } else if (!onMap) onTab(placeTab);
      return;
    }
    if (st.station === undefined || !editable) return;
    setCommentsOf(null);
    if (tab !== "create") onTab("create");
    setBuild("rail");
    focusCommentObject("station", st.station);
  };
  /** Purpose: open the tool a check in the bell belongs to (Create tab), so the check can show its element. */
  const reopenCheck = (source: string) => {
    if (source === "project-area") return onTab("preferences");
    // Stop spacing is measured in the GIS tab's walk analysis, which shows every pair of stops.
    if (source === "stop-spacing" || source === "transfer-walk") return onTab("gis");
    if (source === "platform-width" || source === "custom-rules") return onTab("preferences");
    if (source === "stop-length" || source === "stop-step" || source === "brt-corridor") return onTab("gis");
    if (tab !== "create") onTab("create");
    if (source === "street") {
      const i = savedStreet.findIndex((l) => l.id === lastStreetLine.current);
      setBuild("street");
      if (i >= 0 && i !== editedStreet) switchStreet(i);
    } else if (source === "rail" || source === "depots" || pluginTools.some((x) => x.id === source))
      setBuild(source);
  };
  return {
    commentsOf,
    setCommentsOf,
    commentLabels,
    commentObjects,
    lineStops,
    openStopRef,
    consoleComments,
    reopenCheck,
  };
}
