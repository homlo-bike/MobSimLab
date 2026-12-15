import { useMemo } from "react";
import { useI18n } from "../../i18n/i18n";
import { type CheckItem, usePublishChecks } from "../../shell/checks";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { StreetLinesDoc } from "./saved";
import { stopBuildFindings } from "./stopBuildChecks";

/** Purpose: a length in metres with up to one decimal, as "27.5 m". */
const metres = (m: number) => `${Number(m.toFixed(1))} m`;

/**
 * Purpose: list in Checks, as warnings, the stops too short for their loading areas (design rule `stop_length`)
 * and those with too big a step between the kerb and the vehicle floor (`step_free_stops`). Renders nothing.
 */
export function StopBuildChecks({
  streetLines,
  values,
  onSetStop,
  openLine,
}: {
  streetLines: StreetLinesDoc | null | undefined;
  values: PreferencesDoc["values"] | undefined;
  /**
   * Sets a stop's length (m) or kerb height (mm) in the saved street lines, for the fix under a check; absent, or
   * returning false for a line, where it cannot be set from here (a reader, the line open in the editor).
   */
  onSetStop?: (line: number, point: number, field: "length_m" | "kerb_height_mm", value: number) => boolean;
  /** The line open in the editor, whose stops are set in its own panel: no fix button for its checks. */
  openLine?: number | null;
}) {
  const { t } = useI18n();
  const found = useMemo(() => stopBuildFindings(streetLines, values), [streetLines, values]);
  // A button that sets the value the rule asks for, where it can be set from here.
  const fix = (
    line: number,
    point: number,
    field: "length_m" | "kerb_height_mm",
    value: number,
    label: string,
  ) =>
    onSetStop && line !== openLine
      ? { fixes: [{ label, run: () => void onSetStop(line, point, field, value) }] }
      : {};
  const items: CheckItem[] = found.map((f) =>
    f.kind === "length"
      ? {
          severity: "warning",
          text: t("checks.stopShort", {
            line: f.line,
            stop: f.stop,
            length: metres(f.lengthM),
            areas: String(f.areas),
            vehicle: metres(f.vehicleM),
            need: metres(f.needM),
          }),
          rule: "stop_length",
          ...fix(
            f.lineIndex,
            f.pointIndex,
            "length_m",
            Math.ceil(f.needM),
            t("fix.lengthenStop", { length: metres(Math.ceil(f.needM)) }),
          ),
        }
      : {
          severity: "warning",
          text: t(f.stepMm >= 0 ? "checks.stopStepUp" : "checks.stopStepDown", {
            line: f.line,
            stop: f.stop,
            kerb: `${Math.round(f.kerbMm)} mm`,
            floor: `${Math.round(f.floorMm)} mm`,
            step: `${Math.round(Math.abs(f.stepMm))} mm`,
            limit: `${Math.round(f.limitMm)} mm`,
          }),
          rule: "step_free_stops",
          ...fix(
            f.lineIndex,
            f.pointIndex,
            "kerb_height_mm",
            Math.round(f.floorMm),
            t("fix.setKerb", { height: `${Math.round(f.floorMm)} mm` }),
          ),
        },
  );
  usePublishChecks(
    "stop-length",
    t("checkRule.stop_length"),
    items.filter((i) => i.rule === "stop_length"),
  );
  usePublishChecks(
    "stop-step",
    t("checkRule.step_free_stops"),
    items.filter((i) => i.rule === "step_free_stops"),
  );
  return null;
}
