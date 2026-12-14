import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import type { ProblemKind } from "../road-sim/movementChecks";
import type { ReplayProblem } from "./replayFixes";
import type { MessageKey } from "../../i18n/en";

/** The text of each kind of problem. */
const TEXT: Record<ProblemKind, MessageKey> = {
  teleport: "capacity.replayCheck.teleport",
  offPath: "capacity.replayCheck.offPath",
  tooFast: "capacity.replayCheck.tooFast",
  collision: "capacity.replayCheck.collision",
  appears: "capacity.replayCheck.appears",
  vanishes: "capacity.replayCheck.vanishes",
};

/** Purpose: a time of day as hh:mm:ss. */
export function clockTime(t: number): string {
  const s = Math.max(0, Math.round(t));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
}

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
    text: t(TEXT[p.kind], { vehicle: p.vehicle, time: clockTime(p.t) }),
    detail: t(p.fixed ? "capacity.replayCheck.fixed" : "capacity.replayCheck.notFixed"),
    ...(p.at && map ? { onShow: () => map.flyTo({ center: p.at!, zoom: Math.max(map.getZoom(), 16) }) } : {}),
  }));
  usePublishChecks("replay", t("capacity.replay.title"), items);
  return null;
}
