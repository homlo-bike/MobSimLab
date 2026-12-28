import type { ComponentProps } from "react";
import { AreaChecks } from "../features/area/AreaChecks";
import type { AreaView } from "../features/area/api";
import type { CargoBikeDoc } from "../features/cargo-bike/model";
import type { DepotsDoc } from "../features/depots/types";
import { PlatformWidthChecks } from "../features/railways/PlatformWidthChecks";
import type { Network } from "../features/railways/types";
import { BrtChecks } from "../features/street-lines/BrtChecks";
import { EmptyLineChecks } from "../features/street-lines/EmptyLineChecks";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import { StopBuildChecks } from "../features/street-lines/StopBuildChecks";
import { StopSpacingChecks } from "../features/walk/StopSpacingChecks";
import { TransferWalkChecks } from "../features/walk/TransferWalkChecks";
import type { PluginLinesDoc } from "../kits/saved";
import { CustomRuleChecks } from "./CustomRuleChecks";
import type { PreferencesDoc } from "./preferences";

/**
 * Purpose: the design checks of an open project that run whichever tab is open (stop spacing, transfer walks,
 * platform widths, stop lengths and kerbs, BRT corridors, empty lines, the project's own rules, and drawings
 * outside the project area), each publishing its findings to the message console.
 * Inputs: whether the project has loaded, its area as last read, its drawings, its parameter and design values,
 * its own rules, what fixes a stop's length or kerb height (undefined when the person may not), the street line
 * open in the tool and the one being edited on the Create tab.
 * Output: the check components, which draw nothing themselves.
 */
export function WorkspaceChecks({
  open,
  area,
  railway,
  streetLines,
  depots,
  cargoBike,
  pluginLines,
  values,
  designValues,
  customRules,
  onSetStop,
  openLine,
  editing,
}: {
  open: boolean;
  area: AreaView | null;
  railway: Network | null;
  streetLines: StreetLinesDoc | null;
  depots: DepotsDoc | null;
  cargoBike: CargoBikeDoc | null;
  pluginLines: PluginLinesDoc | null;
  values: PreferencesDoc["values"] | undefined;
  designValues: ComponentProps<typeof PlatformWidthChecks>["values"];
  customRules: ComponentProps<typeof CustomRuleChecks>["rules"];
  onSetStop: ComponentProps<typeof StopBuildChecks>["onSetStop"];
  openLine: number | null;
  editing: number | null;
}) {
  return (
    <>
      {open && <StopSpacingChecks streetLines={streetLines} railway={railway} values={values} />}
      {open && <TransferWalkChecks streetLines={streetLines} railway={railway} values={values} />}
      {open && <PlatformWidthChecks railway={railway} values={designValues} />}
      {open && (
        <StopBuildChecks
          streetLines={streetLines}
          values={values}
          onSetStop={onSetStop}
          openLine={openLine}
        />
      )}
      {open && <BrtChecks streetLines={streetLines} />}
      {open && <EmptyLineChecks streetLines={streetLines} editing={editing} />}
      {open && <CustomRuleChecks rules={customRules} streetLines={streetLines} railway={railway} />}
      {/* An area that follows the drawing grows round what is drawn on its own: nothing is outside it for long. */}
      {area && area.mode !== "auto" && (
        <AreaChecks
          polygons={area.polygons}
          docs={{ streetLines, railway, depots, cargoBike, pluginLines }}
        />
      )}
    </>
  );
}
