/** What the network map and the strip map share: the saved edits, sizes, colours and the legend. */
import type { CSSProperties, ReactNode } from "react";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { findMode } from "../../plugins/registry";
import { RAIL_MODES } from "../railways/modes";
import type { StationFeature, StationStatus } from "../stations/features";
import { MODES } from "../street-lines/modes";
import type { LonLat } from "../street-lines/types";
import type { Pt } from "./layout";
import type { SavedLoom } from "./loom";
import type { Layer, SchematicLine, SectionLevel } from "./lines";
import type { SchematicThumb } from "./thumb";
import type { SchematicView } from "./views";

/** A shape the planner drew on the network map: a tariff zone or a landmark such as the old town. */
export interface SchematicArea {
  id: string;
  name: string;
  kind: "zone" | "landmark";
  /** "#rrggbb". */
  color: string;
  /** Corners, metres east and north of the diagram's origin (like moved stations). */
  points: Pt[];
}

/** The planner's edits of the diagram, saved with the project (drawing kind "schematic"). */
export interface SchematicDoc {
  /** Origin of the pinned positions and areas; set when the first station is moved or area drawn. */
  origin?: LonLat;
  /** Stations the planner moved: station key → metres east and north of `origin`. */
  pins: Record<string, Pt>;
  /** Label place per station key (index into the eight directions, clockwise from east). */
  labels: Record<string, number>;
  /** Name rotation per station key, degrees (−90 to 90; 0 when absent). */
  rotate?: Record<string, number>;
  /** Special statuses per station key (central station, airport and so on). */
  statuses?: Record<string, StationStatus[]>;
  /** Tariff zones and landmarks. */
  areas?: SchematicArea[];
  /** Straighten sections to 45° steps (default on). */
  straighten?: boolean;
  /** Round the corners (default on). */
  curves?: boolean;
  /** Snap to 45° from a neighbour while dragging (default on). */
  snap?: boolean;
  /** Show the status symbols (default on). */
  symbols?: boolean;
  /** Show the station feature symbols recorded in the Create tab (default on). */
  features?: boolean;
  /** Show sea, lakes and rivers (default on). */
  water?: boolean;
  /** Draw rivers at 45° steps like the lines (default on); off: as on the ground, bent with the stations. */
  straightRivers?: boolean;
  /** Size of the station names on the network map, px of the drawing (`LABEL_SIZE` when absent). */
  labelSize?: number;
  /** Longest section without stops, in typical sections (`DEFAULT_LONG_RUN` when absent; 0 keeps ground lengths). */
  longRun?: number;
  /** Show the tariff zones and landmarks (default on). */
  showAreas?: boolean;
  /** Mode layers switched off. */
  hidden?: Layer[];
  /** The city style of the station marks (Berlin when absent). */
  mapStyle?: MapStyle;
  /** The mark of a stop: Berlin ticks and bars when absent, else circles, squares or diamonds. */
  stationShape?: StationShape;
  /** How each line is drawn, by line id (solid without an outline when absent). */
  lineStyles?: Record<string, LineStyle>;
  /** Line badges and feature icons the planner placed freely on the map. */
  placed?: PlacedMark[];
  /** A line under the title. */
  subtitle?: string;
  /** The planner's logo, top right: a PNG data URL and its size in px of the drawing. */
  logo?: { src: string; w: number; h: number };
  /** Rivers drawn as wide bands instead of thin lines. */
  riverStyle?: "wide";
  /** How far apart the stations of an interchange are drawn, px (as laid out when absent; `interchanges.ts`). */
  interchangeGap?: number;
  /** Sections drawn with right-angle corners instead of 45° ones: `sectionKey` of their two stations. */
  squareSections?: string[];
  /** The network laid out by LOOM on the server, for the input it was made for (`loom.ts`). */
  loom?: SavedLoom;
  /** The network as last drawn, small, for the project card (written by the network map). */
  thumb?: SchematicThumb;
  /**
   * The project's other maps (one per mode, say), each with its own edits (`views.ts`); the fields above are the
   * main map's.
   */
  views?: SchematicView[];
}

/** City styles other than Berlin's for the station marks. */
export const MAP_STYLES = ["london", "paris", "hongkong"] as const;
export type MapStyle = (typeof MAP_STYLES)[number];

/** Stop marks other than the Berlin ticks and bars. */
export const STATION_SHAPES = ["circle", "square", "diamond"] as const;
export type StationShape = (typeof STATION_SHAPES)[number];

/** Line strokes other than solid. */
export const LINE_STROKES = ["dashed", "dotted"] as const;

/** How a line is drawn on the network map. */
export interface LineStyle {
  /** Solid when absent. */
  stroke?: (typeof LINE_STROKES)[number];
  /** Width of a dark outline on each side, px (none when absent). */
  outline?: number;
  /** A second colour: the line is drawn as two stripes side by side (one colour when absent). */
  color2?: string;
}

/** Outline widths offered, px. */
export const OUTLINES = [0, 1, 2, 3] as const;

/** Purpose: the key of a section between two stations, the same both ways (station keys, sorted). */
export function sectionKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * A line's badge or a feature icon placed on the network map. `at` is metres east and north of `origin`;
 * absent until it is first dragged (drawn in the middle of the map).
 */
export type PlacedMark = { id: string; at?: Pt } & (
  { kind: "badge"; line: string } | { kind: "icon"; icon: StationFeature }
);

/** The tallest and widest a logo is drawn, px of the drawing. */
export const LOGO_H = 48;
export const LOGO_W = 180;

export const EMPTY_SCHEMATIC: SchematicDoc = { pins: {}, labels: {} };

/** Name rotations offered for long station names, degrees. */
export const ROTATIONS = [-90, -45, -30, 0, 30, 45, 90] as const;

/** Screen pixels per diagram unit (the typical distance between stations). */
export const PX = 110;
export const PAD = 70;
export const LINE_W = 6;
export const GAP = 7;
export const LABEL_SIZE = 13;
/** Smallest and largest station name size offered, px of the drawing: below 10 px names are hard to read. */
export const LABEL_SIZE_MIN = 10;
export const LABEL_SIZE_MAX = 32;

/** Purpose: the station name size of a diagram, within the offered range. */
export function labelSizeOf(doc: Pick<SchematicDoc, "labelSize">): number {
  const v = doc.labelSize;
  if (typeof v !== "number" || !Number.isFinite(v)) return LABEL_SIZE;
  return Math.min(LABEL_SIZE_MAX, Math.max(LABEL_SIZE_MIN, Math.round(v)));
}
export const SYMBOL_SIZE = 15;
export const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
/*
 * The diagrams' own colours are CSS variables with the light colour as the fallback: on screen they follow dark
 * mode (index.css), and exported files (export.ts) keep the light colours.
 */
export const PAPER = "var(--diagram-paper, #ffffff)";
export const INK = "var(--diagram-ink, #1e293b)";
export const MUTED = "var(--diagram-muted, #475569)";
/** Small notes and axis labels. */
export const NOTE = "var(--diagram-note, #64748b)";
/** Rules and guide lines. */
export const RULE = "var(--diagram-rule, #cbd5e1)";
export const WATER_FILL = "var(--diagram-water, #cfe8f7)";
export const WATER_LINE = "var(--diagram-water-line, #9fd0ee)";

export const LAYER_LABEL: Record<Layer, MessageKey> = {
  bus: "schematic.layer.bus",
  brt: "schematic.layer.brt",
  tram: "schematic.layer.tram",
  metro: "schematic.layer.metro",
  regional: "schematic.layer.regional",
  long_distance: "schematic.layer.long_distance",
  other: "schematic.layer.other",
};

/** How the strip map groups what a line runs on, with its colour and name. */
export type LevelBand = "underground" | "cutting" | "street" | "elevated" | "ramp" | "aerial" | "water";
export const LEVEL_BANDS: readonly LevelBand[] = [
  "underground",
  "cutting",
  "street",
  "elevated",
  "ramp",
  "aerial",
  "water",
];
export const LEVEL_COLOR: Record<LevelBand, string> = {
  underground: "var(--diagram-underground, #334155)",
  cutting: "#8a6a45",
  street: "#a8a29e",
  elevated: "#7c3aed",
  ramp: "#cbd5e1",
  aerial: "#0284c7",
  water: "#38bdf8",
};
export const LEVEL_LABEL: Record<LevelBand, MessageKey> = {
  underground: "schematic.level.underground",
  cutting: "schematic.level.cutting",
  street: "schematic.level.street",
  elevated: "schematic.level.elevated",
  ramp: "schematic.level.ramp",
  aerial: "schematic.level.aerial",
  water: "schematic.level.water",
};

/** Purpose: the strip map's group of a section level. */
export function bandOf(level: SectionLevel): LevelBand {
  if (level === "underground" || level === "underground2") return "underground";
  if (level === "elevated" || level === "elevated2") return "elevated";
  return level;
}

/** Purpose: the label of a mode id (rail, street or plugin mode). */
export function useModeLabel(): (mode: string) => string {
  const { t } = useI18n();
  return (mode) => {
    const rail = RAIL_MODES.find((m) => m.id === mode);
    if (rail) return t(rail.label);
    const street = MODES[mode as keyof typeof MODES];
    if (street) return t(street.label);
    return findMode(mode)?.mode.label ?? mode;
  };
}

/** Purpose: black or white, whichever reads better on a colour. */
export function textOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#ffffff";
  const n = parseInt(m[1]!, 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#0f172a" : "#ffffff";
}

/** Purpose: the on-screen size of a diagram: fitted to the page width (zoom null), or at a zoom. */
export function sized(width: number, height: number, zoom: number | null): CSSProperties {
  return zoom === null
    ? { width: "100%", maxWidth: width, height: "auto" }
    : { width: width * zoom, height: height * zoom };
}

/** Purpose: the diagram's legend and footer, under the drawing. Output: SVG elements and their height. */
export function legend(
  lines: readonly SchematicLine[],
  width: number,
  top: number,
  modeLabel: (m: string) => string,
  footer: string,
  extra: { key: string; node: (x: number, y: number) => ReactNode; label: string }[] = [],
): { node: ReactNode; height: number } {
  const colW = 230;
  const cols = Math.max(1, Math.floor((width - PAD) / colW));
  const items = lines.length + extra.length;
  const rows = Math.ceil(items / cols);
  const height = 30 + rows * 26 + 34;
  const at = (i: number): Pt => [PAD / 2 + (i % cols) * colW, top + 20 + Math.floor(i / cols) * 26];
  return {
    height,
    node: (
      <g fontFamily={FONT}>
        {lines.map((l, i) => {
          const [x, y] = at(i);
          return (
            <g key={l.id}>
              <rect x={x} y={y} width={36} height={16} rx={4} fill={l.color} />
              <text
                x={x + 18}
                y={y + 12}
                fontSize={10}
                fontWeight={700}
                textAnchor="middle"
                fill={textOn(l.color)}
              >
                {l.name.length > 5 ? "" : l.name}
              </text>
              <text x={x + 44} y={y + 12.5} fontSize={12} fill={INK}>
                {l.name} · {modeLabel(l.mode)}
              </text>
            </g>
          );
        })}
        {extra.map((e, j) => {
          const [x, y] = at(lines.length + j);
          return (
            <g key={e.key}>
              {e.node(x, y)}
              <text x={x + 44} y={y + 12.5} fontSize={12} fill={INK}>
                {e.label}
              </text>
            </g>
          );
        })}
        <text x={PAD / 2} y={top + height - 10} fontSize={10} fill={NOTE}>
          {footer}
        </text>
      </g>
    ),
  };
}

/** Purpose: the line under a diagram naming the project and the date. */
export function useFooter(title: string): string {
  const { t, language } = useI18n();
  const date = new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(new Date());
  return t("schematic.footer", { project: title, date });
}
