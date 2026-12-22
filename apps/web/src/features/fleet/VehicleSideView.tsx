import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import { ownVehicleById } from "./registry";
import { sideViewImage, sideViewUrl } from "./sideViews";

/** Pixels per metre: the same scale for every vehicle, so a bus and a train can be compared. */
export const SIDE_VIEW_PX_PER_M = 10;
/** Length of the scale ruler, m. */
const RULER_M = 10;

/**
 * Purpose: show a catalogue vehicle's side view to scale under the vehicle a line runs, in the line's
 * colour, with a 10 m ruler at the bottom left and no other text. Long trains scroll sideways. The panel
 * follows the light or dark theme, with a ground line under the wheels. A vehicle without a drawing gets the
 * fallback drawn from its numbers; nothing shows while it is being made, or for an unknown vehicle.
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
  const [shown, setShown] = useState<{ key: string; vehicleId: string; src: string | null } | null>(null);
  // An own vehicle's numbers too: one edited in place keeps its id, and its fallback is drawn from them.
  const own = ownVehicleById(vehicleId);
  const ownKey = own
    ? JSON.stringify([
        own.mode,
        own.length_m,
        own.height_m,
        own.floor_height_mm,
        own.cars,
        own.articulations,
        own.axles_m,
        own.energy,
      ])
    : "";
  const key = `${vehicleId}|${colour}|${props.lengthM}|${ownKey}`;
  useEffect(() => {
    if (!vehicleId) return;
    let live = true;
    sideViewImage(vehicleId, colour).then(
      (src) => live && setShown({ key, vehicleId, src }),
      // Unreachable file: the plain drawing stays.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [vehicleId, colour, key]);
  // While a new image is made, the plain drawing shows, or else the same vehicle's last image, so the panel
  // does not drop out and back in on every colour or edit.
  const src =
    shown?.key === key
      ? (shown.src ?? url)
      : (url ?? (shown && shown.vehicleId === vehicleId ? shown.src : null));
  if (!src || !(props.lengthM > 0)) return null;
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
      <img src={src} alt={label} width={width} className="block h-auto max-w-none" style={{ width }} />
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
