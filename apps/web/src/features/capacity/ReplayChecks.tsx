import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import type { ReplayProblem } from "./replayFixes";
import { problemText } from "./simulationFindings";

/**
 * Purpose: list in Checks what the server's checks found in the replay shown (replayFixes.ts): each problem with
 * the vehicle and the time, as information when the replay was fixed and as a warning when it still shows it.
 * A problem with a place shows it on the map. Renders nothing.
 */
export function ReplayChecks({
  problems,
  map,
}: {
  problems: readonly ReplayProblem[];
  map: MapLibreMap | null;
}) {
  const { t } = useI18n();
  const items: CheckItem[] = problems.map((p) => ({
    severity: p.fixed ? "info" : "warning",
    text: problemText(p, t),
    detail: t(p.fixed ? "capacity.replayCheck.fixed" : "capacity.replayCheck.notFixed"),
    ...(p.at && map ? { onShow: () => map.flyTo({ center: p.at!, zoom: Math.max(map.getZoom(), 16) }) } : {}),
  }));
  usePublishChecks("replay", t("capacity.replay.title"), items);
  return null;
}
