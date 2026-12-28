import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useState } from "react";
import { engineErrorText } from "../i18n/engine";
import type { ProjectsApi } from "../projects/api";
import type { DrawingVersion } from "../projects/versions";
import { clearVersionPreview, showVersionPreview } from "./versionPreview";

/**
 * Purpose: version history in the workspace: whether its panel is open, and an earlier railway version shown on
 * the map. Inputs: the API client, the project and the map (null until it loads). Output: the panel's state, the
 * version previewed and why its preview could not be shown. Side effects: draws the previewed version on the map
 * and clears it when it is closed or the project changes.
 */
export function useVersionPreview(api: ProjectsApi, projectId: string, map: MapLibreMap | null) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewed, setPreviewed] = useState<DrawingVersion | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  useEffect(() => {
    if (!map || !previewed || typeof api.versionPreview !== "function") return;
    let gone = false;
    setPreviewError(null);
    api.versionPreview(projectId, previewed.version).then(
      (data) => {
        if (!gone) showVersionPreview(map, data);
      },
      (e: unknown) => {
        if (!gone) setPreviewError(engineErrorText(e));
      },
    );
    return () => {
      gone = true;
      clearVersionPreview(map);
    };
  }, [map, previewed, api, projectId]);
  useEffect(() => setPreviewed(null), [projectId]);
  return { historyOpen, setHistoryOpen, previewed, setPreviewed, previewError };
}
