import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import { sideViewImage, sideViewUrl } from "./sideViews";

/** Pixels per metre: the same scale for every vehicle, so a bus and a train can be compared. */
export const SIDE_VIEW_PX_PER_M = 10;
/** Length of the scale ruler, m. */
const RULER_M = 10;

/**
 * Purpose: show a catalogue vehicle's side view to scale under the vehicle a line runs, in the line's
 * colour, with a 10 m ruler at the bottom left and no other text. Long trains scroll sideways. The panel
 * follows the light or dark theme, with a ground line under the wheels. Shows nothing for a vehicle without
 * a drawing.
 */
export function VehicleSideView(props: {
  vehicleId: string | null | undefined;
  name: string;
  lengthM: number;
  /** The line's colour, "#rrggbb"; other values keep the drawing's own colours. */
  colour: string;
}) {
  const { t } = useI18n();
  const { vehicleId, colour } = props;
  const url = sideViewUrl(vehicleId);
  const [shown, setShown] = useState<{ key: string; src: string } | null>(null);
  const key = `${vehicleId}|${colour}`;
  useEffect(() => {
    if (!vehicleId || !url) return;
    let live = true;
    sideViewImage(vehicleId, colour).then(
      (src) => live && src && setShown({ key: `${vehicleId}|${colour}`, src }),
      // Unreachable file: the plain drawing stays.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [vehicleId, colour, url]);
  if (!url || !(props.lengthM > 0)) return null;
  const width = Math.round(props.lengthM * SIDE_VIEW_PX_PER_M);
  const label = t("fleet.sideViewAlt", { name: props.name });
  return (
    <div
      className="overflow-x-auto rounded border border-slate-200 bg-white p-2"
      data-testid="vehicle-side-view"
      // Focusable so a keyboard can scroll a long train sideways.
      tabIndex={0}
      role="group"
      aria-label={label}
    >
      <img
        src={shown?.key === key ? shown.src : url}
        alt={label}
        width={width}
        className="block h-auto max-w-none"
        style={{ width }}
      />
      <div aria-hidden="true" className="h-px bg-slate-400" style={{ width }} />
      <div
        aria-hidden="true"
        className="mt-1.5 flex items-end gap-1.5 text-[10px] leading-none text-slate-600"
      >
        <span
          className="h-1.5 border-x border-b border-slate-600"
          style={{ width: RULER_M * SIDE_VIEW_PX_PER_M }}
        />
        <span dir="ltr">{withUnit(RULER_M, "m")}</span>
      </div>
    </div>
  );
}
