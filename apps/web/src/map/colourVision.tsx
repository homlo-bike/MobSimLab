import { type CSSProperties, useId, useSyncExternalStore } from "react";
import { useI18n } from "../i18n/i18n";
import type { MessageKey } from "../i18n/messages";

/**
 * Colour vision preview: the map and the schematic as people with a colour vision deficiency see them, so line
 * colours, noise bands and coverage colours can be checked. A preview for this browser tab only; nothing is saved.
 *
 * The three dichromacies use the matrices of Machado, Oliveira and Fernandes (2009), "A physiologically-based
 * model for simulation of color vision deficiency", IEEE TVCG 15(6), at severity 1.0, applied in linear RGB (the
 * default colour space of SVG filters). Achromatopsia keeps the luminance only (ITU-R BT.709 weights).
 */
export const COLOUR_VISIONS = ["none", "protanopia", "deuteranopia", "tritanopia", "achromatopsia"] as const;
export type ColourVision = (typeof COLOUR_VISIONS)[number];

/** Rows of the 3×3 matrix from linear RGB to the simulated linear RGB. */
export const COLOUR_VISION_MATRIX: Record<Exclude<ColourVision, "none">, readonly number[]> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
  achromatopsia: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
};

const LABEL: Record<ColourVision, MessageKey> = {
  none: "map.cvd.none",
  protanopia: "map.cvd.protanopia",
  deuteranopia: "map.cvd.deuteranopia",
  tritanopia: "map.cvd.tritanopia",
  achromatopsia: "map.cvd.achromatopsia",
};

const filterId = (v: ColourVision) => `msl-cvd-${v}`;

let current: ColourVision = "none";
const listeners = new Set<() => void>();

/** Purpose: the SVG filters, added to the page once, when a preview is first chosen. Side effects: adds an element to the body. */
function ensureFilters(): void {
  if (typeof document === "undefined" || document.getElementById("msl-cvd")) return;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("id", "msl-cvd");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.style.position = "absolute";
  for (const [name, m] of Object.entries(COLOUR_VISION_MATRIX)) {
    const filter = document.createElementNS(ns, "filter");
    filter.setAttribute("id", filterId(name as ColourVision));
    filter.setAttribute("color-interpolation-filters", "linearRGB");
    const fe = document.createElementNS(ns, "feColorMatrix");
    fe.setAttribute("type", "matrix");
    fe.setAttribute(
      "values",
      [m.slice(0, 3), m.slice(3, 6), m.slice(6, 9)].map((row) => `${row.join(" ")} 0 0`).join(" ") +
        " 0 0 0 1 0",
    );
    filter.appendChild(fe);
    svg.appendChild(filter);
  }
  document.body.appendChild(svg);
}

/** Purpose: choose the preview for every map and schematic on the page. Side effects: tells the views. */
export function setColourVision(v: ColourVision): void {
  if (v === current) return;
  if (v !== "none") ensureFilters();
  current = v;
  listeners.forEach((f) => f());
}

/** Purpose: the preview chosen now; the component is drawn again when it changes. */
export function useColourVision(): ColourVision {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => current,
    () => "none" as const,
  );
}

/** Purpose: the style that shows an element through the chosen preview; none for normal vision. */
export function colourVisionStyle(v: ColourVision): CSSProperties | undefined {
  return v === "none" ? undefined : { filter: `url(#${filterId(v)})` };
}

/** Purpose: the choice of colour vision preview, for the map's layers menu and the schematic's panel. */
export function ColourVisionPicker({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  const id = useId();
  const v = useColourVision();
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <label htmlFor={id} className="caps">
        {t("map.cvd")}
      </label>
      <span className="field">
        <select id={id} value={v} onChange={(e) => setColourVision(e.target.value as ColourVision)}>
          {COLOUR_VISIONS.map((x) => (
            <option key={x} value={x}>
              {t(LABEL[x])}
            </option>
          ))}
        </select>
      </span>
      <p className="text-xs text-slate-500">{t("map.cvd.hint")}</p>
    </div>
  );
}
