import { useEffect, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import { Dialog } from "../../shell/Dialog";
import { ownVehicleById } from "./registry";
import { sideViewFacts, sideViewImage, sideViewUrl } from "./sideViews";

/** Pixels per metre: the same scale for every vehicle, so a bus and a train can be compared. */
export const SIDE_VIEW_PX_PER_M = 10;
/** Pixels per metre in the larger view, the same for every vehicle too. */
export const LARGE_VIEW_PX_PER_M = 30;
/** Length of the scale ruler, m. */
const RULER_M = 10;

/** A length or height in metres to one decimal, with the language's unit symbol. */
const metres = (m: number) => withUnit(Math.round(m * 10) / 10, "m");

/**
 * Purpose: the drawing at `pxPerM`, `units` times one behind the other, with a ground line under the wheels
 * (none for a hanging cabin) and the 10 m ruler at the bottom left. Inputs: the image, one unit's length, the
 * scale, whether to draw the ground. Output: the markup.
 */
function ScaledDrawing(props: {
  src: string;
  label: string;
  lengthM: number;
  units: number;
  pxPerM: number;
  ground: boolean;
}) {
  const width = Math.round(props.lengthM * props.pxPerM);
  const all = width * props.units;
  return (
    <>
      <div className="flex" style={{ width: all }}>
        {Array.from({ length: props.units }, (_, i) => (
          <img
            key={i}
            src={props.src}
            // One description for the whole train: the copies after the first are decoration.
            alt={i === 0 ? props.label : ""}
            width={width}
            className="block h-auto max-w-none"
            style={{ width }}
          />
        ))}
      </div>
      {props.ground && <div aria-hidden="true" className="h-px bg-slate-400" style={{ width: all }} />}
      <div
        aria-hidden="true"
        className="mt-1.5 flex items-end gap-1.5 text-[10px] leading-none text-slate-600"
      >
        <span
          className="h-1.5 border-x border-b border-slate-600"
          style={{ width: RULER_M * props.pxPerM }}
        />
        <span dir="ltr">{withUnit(RULER_M, "m")}</span>
      </div>
    </>
  );
}

/**
 * Purpose: show a catalogue vehicle's side view to scale under the vehicle a line runs, in the line's
 * colour, with a 10 m ruler at the bottom left and no other text. Long trains scroll sideways. The panel
 * follows the light or dark theme, with a ground line under the wheels. A vehicle without a drawing gets the
 * fallback drawn from its numbers; nothing shows while it is being made, or for an unknown vehicle. Tapping the
 * picture opens a larger view of the whole train as coupled on the line, with its length and height.
 */
export function VehicleSideView(props: {
  vehicleId: string | null | undefined;
  name: string;
  lengthM: number;
  /** The line's colour, "#rrggbb"; other values keep the drawing's own colours. */
  colour: string;
  /** Units coupled on the line; the larger view shows the whole train. Default 1. */
  units?: number;
  /** Draw the ground line under the wheels; false for a cable car cabin, which hangs. Default true. */
  ground?: boolean;
}) {
  const { t } = useI18n();
  const { vehicleId, colour } = props;
  const [large, setLarge] = useState(false);
  // The height the larger view states, read from the catalogue file or the own vehicle when it opens.
  const [heightM, setHeightM] = useState<{ vehicleId: string; m: number | null } | null>(null);
  useEffect(() => {
    if (!large || !vehicleId) return;
    let live = true;
    sideViewFacts(vehicleId).then(
      (f) => live && setHeightM({ vehicleId, m: f?.heightM ?? null }),
      () => live && setHeightM({ vehicleId, m: null }),
    );
    return () => {
      live = false;
    };
  }, [large, vehicleId]);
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
  const units = Math.max(1, Math.round(props.units ?? 1));
  const label = t("fleet.sideViewAlt", { name: props.name });
  const length = metres(props.lengthM * units);
  const h = heightM && heightM.vehicleId === vehicleId ? heightM.m : null;
  const height = h && h > 0 ? metres(h) : "";
  return (
    <>
      <div
        className="overflow-x-auto rounded border border-slate-200 bg-white p-2"
        data-testid="vehicle-side-view"
        role="group"
        aria-label={label}
      >
        {/* The picture opens the larger view; the button also lets a keyboard scroll a long train sideways. */}
        <button
          type="button"
          className="block cursor-zoom-in rounded focus-visible:outline-2 focus-visible:outline-offset-2"
          aria-label={t("fleet.sideViewOpen", { name: props.name })}
          aria-haspopup="dialog"
          onClick={() => setLarge(true)}
        >
          <ScaledDrawing
            src={src}
            label={label}
            lengthM={props.lengthM}
            units={1}
            pxPerM={SIDE_VIEW_PX_PER_M}
            ground={props.ground ?? true}
          />
        </button>
      </div>
      {large && (
        <Dialog
          title={props.name}
          subtitle={
            units > 1
              ? t(height ? "fleet.sideViewCoupled" : "fleet.sideViewCoupledLength", {
                  units,
                  unit: metres(props.lengthM),
                  length,
                  height,
                })
              : t(height ? "fleet.sideViewSize" : "fleet.sideViewLength", { length, height })
          }
          onClose={() => setLarge(false)}
          width="max-w-6xl"
        >
          <div
            className="overflow-x-auto rounded border border-slate-200 bg-white p-3"
            data-testid="vehicle-side-view-large"
            // Focusable so a keyboard can scroll a long train sideways.
            tabIndex={0}
            role="group"
            aria-label={label}
          >
            <ScaledDrawing
              src={src}
              label={label}
              lengthM={props.lengthM}
              units={units}
              pxPerM={LARGE_VIEW_PX_PER_M}
              ground={props.ground ?? true}
            />
          </div>
        </Dialog>
      )}
    </>
  );
}
