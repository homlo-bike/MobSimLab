/**
 * The network diagram (FR-SCH-01, ADR-0041): every visible line, stations to drag and click, names to place
 * and rotate, status and feature symbols, water for orientation and the planner's tariff zones and landmarks.
 */
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../i18n/i18n";
import { type StationFeature, type StationStatus, SymbolMark, symbolLabel } from "../stations/features";
import {
  FONT,
  GAP,
  INK,
  MUTED,
  PAPER,
  labelSizeOf,
  legend,
  LINE_W,
  PAD,
  PX,
  type SchematicArea,
  type SchematicDoc,
  sectionKey,
  textOn,
  sized,
  SYMBOL_SIZE,
  useFooter,
  WATER_FILL,
  WATER_LINE,
} from "./common";
import { DEFAULT_LONG_RUN, defaultOrigin, type Pt, snapToNeighbours } from "./layout";
import { useLayout } from "./away";
import { ConsoleBusy } from "../../shell/JobProgress";
import { engineErrorText } from "../../i18n/engine";
import type { Layer, SchematicNetwork } from "./lines";
import { loomPlaces } from "./loom";
import { routeOf } from "./corridors";
import { bundles, LABEL_DIRS, offsetPolyline, pathD, placeLabels, sectionStarts } from "./paths";
import { linesAtStations, StationMark } from "./marks";
import { LinePopup } from "./LinePopup";
import { interchangeLinks, spaceInterchanges } from "./interchanges";
import { StationPopup } from "./StationPopup";
import { symbolsAt } from "./StripMap";
import { schematicThumb } from "./thumb";
import { schematicRivers, warp, type WaterShapes } from "./water";

/** An area being drawn: its corners so far, metres from the origin. */
export interface AreaDraft {
  points: Pt[];
}

/** Purpose: the centre of a polygon's corners (for its name). */
function centreOf(pts: readonly Pt[]): Pt {
  const n = Math.max(1, pts.length);
  return [pts.reduce((a, p) => a + p[0], 0) / n, pts.reduce((a, p) => a + p[1], 0) / n];
}

export function NetworkMap({
  svgRef,
  net,
  doc,
  hidden,
  zoom,
  editable,
  onDoc,
  title,
  modeLabel,
  selected,
  onSelect,
  onLine,
  water,
  draft,
  onDraft,
  selectedArea,
  onLaid,
  onLayoutBusy,
}: {
  svgRef: React.RefObject<SVGSVGElement | null>;
  net: SchematicNetwork;
  doc: SchematicDoc;
  hidden: Set<Layer>;
  /** Screen zoom; null fits the width of the page. */
  zoom: number | null;
  selected: number | null;
  onSelect: (i: number | null) => void;
  /** Opens a line's strip map. */
  onLine: (id: string) => void;
  editable: boolean;
  onDoc: (patch: Partial<SchematicDoc>) => void;
  title: string;
  modeLabel: (m: string) => string;
  /** Water to draw (already fetched); null for none. */
  water: WaterShapes | null;
  /** An area being drawn: clicks on the map add corners. */
  draft: AreaDraft | null;
  onDraft: (d: AreaDraft) => void;
  /** The area whose corners can be dragged. */
  selectedArea: string | null;
  /** Called once a new layout is drawn (it comes from its engine after the render that asked for it). */
  onLaid?: () => void;
  /** Told whether the layout asked for is still being worked out (an export waits for it). */
  onLayoutBusy?: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const footer = useFooter(title);
  const origin = doc.origin ?? defaultOrigin(net);
  const straighten = doc.straighten !== false;
  const curves = doc.curves !== false;
  const snap = doc.snap !== false;
  const [ox, oy] = origin;
  const longRun = doc.longRun ?? DEFAULT_LONG_RUN;
  const nameSize = labelSizeOf(doc);
  // LOOM's layout when one is saved for the network as it is now (`loom.ts`), else the quick layout.
  const base = useMemo(
    () => loomPlaces(net, { loom: doc.loom, straighten }, [ox, oy], longRun),
    [net, doc.loom, straighten, ox, oy, longRun],
  );
  // Worked out away from the page: thousands of stations take seconds (the one before shows meanwhile).
  const layoutState = useLayout(net, origin, doc.pins, straighten, longRun, base);
  const laid = layoutState.laid;
  useLayoutEffect(() => onLaid?.(), [laid, onLaid]);
  useEffect(() => onLayoutBusy?.(layoutState.busy), [layoutState.busy, onLayoutBusy]);
  const unit = laid.unit;
  // Stations with the same name within walking distance are one interchange: joined, at the planner's spacing.
  const links = useMemo(() => interchangeLinks(net), [net]);
  const interchangeGap = doc.interchangeGap ?? 0;
  const pos = useMemo(
    () =>
      spaceInterchanges(
        laid.pos,
        links,
        (interchangeGap * laid.unit) / PX,
        net.stations.map((st) => st.key in doc.pins),
      ),
    [laid, links, interchangeGap, net, doc.pins],
  );
  const [drag, setDrag] = useState<{ i: number; at: Pt } | null>(null);
  // A placed badge or icon being dragged, and where to (world metres).
  const [markDrag, setMarkDrag] = useState<{ id: string; at: Pt } | null>(null);
  // The line section clicked: its line, stations and where on the drawing (for its pop-up).
  const [lineSel, setLineSel] = useState<{
    id: string;
    a: string;
    b: string;
    names: [string, string];
    at: Pt;
  } | null>(null);
  const [cornerDrag, setCornerDrag] = useState<{ area: string; k: number; at: Pt } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  const lines = net.lines.filter((l) => !hidden.has(l.layer));
  // Stations a shown line stops at; the frame also takes in the stations the lines only pass.
  const shown = new Set(lines.flatMap((l) => l.stops));
  const framed = new Set(lines.flatMap(routeOf));
  const world = pos.map((p, i) => (drag?.i === i ? drag.at : p));
  const s = PX / unit;
  // Keep the frame from the layout (not the drag) so the drawing does not jump while dragging.
  const fxs = [...framed].map((i) => pos[i]![0]);
  const fys = [...framed].map((i) => pos[i]![1]);
  const fMinX = fxs.length ? Math.min(...fxs) : 0;
  const fMaxX = fxs.length ? Math.max(...fxs) : 0;
  const fMinY = fys.length ? Math.min(...fys) : 0;
  const fMaxY = fys.length ? Math.max(...fys) : 0;
  const screen = (p: Pt): Pt => [(p[0] - fMinX) * s + PAD + 60, (fMaxY - p[1]) * s + PAD + 40];
  const sp = world.map(screen);
  const width = Math.max(480, (fMaxX - fMinX) * s + 2 * PAD + 120);
  const drawH = (fMaxY - fMinY) * s + 2 * PAD + 80;

  const showWater = doc.water !== false && !!water;
  const straightRivers = doc.straightRivers !== false;
  const areas = doc.showAreas !== false || draft ? (doc.areas ?? []) : [];

  // Water: ground places bent along with the stations, then onto the screen.
  const waterPaths = useMemo(() => {
    if (!showWater || !water) return null;
    const f = warp(
      [ox, oy],
      net.stations.map((st) => st.lonlat),
      pos,
    );
    const ring = (r: readonly [number, number][]) =>
      r
        .map((p, k) => {
          const [x, y] = screen(f(p));
          return `${k ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join("") + "Z";
    const toD = (pts: readonly Pt[]) =>
      pts
        .map((p, k) => {
          const [x, y] = screen(p);
          return `${k ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join("");
    const bent = water.rivers.map((r) => ({ line: r.line.map(f), kind: r.kind }));
    // Whether any water reaches the drawing: the legend names water only when the map shows some. A shape
    // counts when its box on the screen overlaps the drawing (below the title, inside the width).
    const overlaps = (pts: readonly Pt[]) => {
      if (pts.length === 0) return false;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const p of pts) {
        const [x, y] = screen(p);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      return x1 >= 0 && x0 <= width && y1 >= 52 && y0 <= drawH;
    };
    const seen =
      [...water.sea, ...water.areas].some((r) => overlaps(r.map(f))) || bent.some((r) => overlaps(r.line));
    if (!seen) return null;
    // Schematic rivers run at 45° steps like the lines, corners rounded when the lines' are.
    const rivers = straightRivers
      ? schematicRivers(bent, unit, pos).map((r) => ({
          d: pathD(r.line.map(screen), curves ? PX * 0.4 : 0),
          kind: r.kind,
        }))
      : bent.map((r) => ({ d: toD(r.line), kind: r.kind }));
    return {
      fill: [...water.sea, ...water.areas].map(ring).join(""),
      rivers,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `screen` reads only fMinX, fMaxY and s, which are listed
  }, [showWater, straightRivers, curves, unit, water, ox, oy, net, pos, fMinX, fMaxY, s, width, drawH]);

  const used = new Set<StationStatus | StationFeature>();
  for (const i of shown) for (const id of symbolsAt(net, i, doc)) used.add(id);
  const extras = [
    ...(waterPaths
      ? [
          {
            key: "water",
            label: t("schematic.water"),
            node: (x: number, y: number) => (
              <rect x={x} y={y} width={36} height={16} rx={4} fill={WATER_FILL} />
            ),
          },
        ]
      : []),
    ...areas.map((a) => ({
      key: `area-${a.id}`,
      label: `${a.name} · ${t(a.kind === "zone" ? "schematic.area.zone" : "schematic.area.landmark")}`,
      node: (x: number, y: number) => (
        <rect
          x={x}
          y={y}
          width={36}
          height={16}
          rx={4}
          fill={a.color}
          fillOpacity={0.15}
          stroke={a.color}
          strokeDasharray={a.kind === "zone" ? "5 3" : undefined}
          strokeWidth={1.5}
        />
      ),
    })),
    ...[...used].map((id) => ({
      key: id,
      label: t(symbolLabel(id)),
      node: (x: number, y: number) => <SymbolMark id={id} x={x + 18} y={y + 8} size={16} />,
    })),
  ];
  const leg = legend(lines, width, drawH, modeLabel, footer, extras);
  const height = drawH + leg.height;

  const bundle = bundles(lines);
  const neighbours = (i: number): number[] => {
    const out = new Set<number>();
    for (const l of lines) {
      const r = routeOf(l);
      r.forEach((x, k) => {
        if (x !== i) return;
        if (k > 0) out.add(r[k - 1]!);
        if (k < r.length - 1) out.add(r[k + 1]!);
      });
    }
    out.delete(i);
    return [...out];
  };

  const toWorld = (e: { clientX: number; clientY: number }): Pt | null => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM?.();
    if (!svg || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [(p.x - PAD - 60) / s + fMinX, fMaxY - (p.y - PAD - 40) / s];
  };
  const onMove = (e: ReactPointerEvent) => {
    const w = drag || cornerDrag || markDrag ? toWorld(e) : null;
    if (!w) return;
    if (markDrag) {
      setMarkDrag({ id: markDrag.id, at: w });
      return;
    }
    if (cornerDrag) {
      setCornerDrag({ ...cornerDrag, at: w });
      return;
    }
    if (!drag) return;
    const at = snap
      ? snapToNeighbours(
          w,
          neighbours(drag.i).map((n) => world[n]!),
          unit * 0.35,
        )
      : w;
    setDrag({ i: drag.i, at });
  };
  const onUp = () => {
    if (markDrag) {
      onDoc({
        origin,
        placed: (doc.placed ?? []).map((m) => (m.id === markDrag.id ? { ...m, at: markDrag.at } : m)),
      });
      setMarkDrag(null);
      return;
    }
    if (cornerDrag) {
      const list = (doc.areas ?? []).map((a) =>
        a.id === cornerDrag.area
          ? { ...a, points: a.points.map((p, k) => (k === cornerDrag.k ? cornerDrag.at : p)) }
          : a,
      );
      onDoc({ origin, areas: list });
      setCornerDrag(null);
      return;
    }
    if (!drag) return;
    const st = net.stations[drag.i]!;
    const moved = Math.hypot(drag.at[0] - pos[drag.i]![0], drag.at[1] - pos[drag.i]![1]) > unit * 0.02;
    if (moved) {
      // The station stays where it was put; the others are laid out around it again.
      onDoc({ origin, pins: { ...doc.pins, [st.key]: drag.at } });
    }
    setDrag(null);
  };
  const onBackground = (e: React.MouseEvent) => {
    if (!draft) return;
    const w = toWorld(e);
    if (w) onDraft({ points: [...draft.points, w] });
  };

  const starts = sectionStarts(lines);
  // Sections the planner gave right-angle corners, by the indices of their stations.
  const square = useMemo(() => {
    const at = new Map(net.stations.map((st, i) => [st.key, i]));
    const out = new Set<string>();
    for (const k of doc.squareSections ?? []) {
      const [a, b] = k.split("|").map((x) => at.get(x));
      if (a !== undefined && b !== undefined) out.add(`${Math.min(a, b)}-${Math.max(a, b)}`);
    }
    return out;
  }, [net, doc.squareSections]);
  const drawn = lines.map((l) => {
    const o = offsetPolyline(l, sp, bundle, GAP, straighten, starts, square);
    // Corners round off (smaller between stations), except the bends of right-angle sections.
    const round = (x: { sharp: boolean[]; station: boolean[] }) => (k: number) =>
      !curves || x.sharp[k] ? 0 : x.station[k] ? GAP * 1.5 : PX * 0.4;
    const d = pathD(o.pts, round(o));
    // A two-colour line: two stripes side by side, each half the width.
    const color2 = doc.lineStyles?.[l.id]?.color2;
    const stripes = color2
      ? ([-1, 1] as const).map((k) => {
          const x = offsetPolyline(l, sp, bundle, GAP, straighten, starts, square, (k * LINE_W) / 4);
          return { d: pathD(x.pts, round(x)), color: k < 0 ? l.color : color2 };
        })
      : null;
    return { line: l, ...o, d, stripes };
  });
  const hits = linesAtStations(drawn, curves ? GAP * 1.5 : 0);
  // The project card shows the network as drawn here: keep its small picture up to date in the saved edits.
  const thumb = JSON.stringify(schematicThumb(drawn.map((x) => ({ color: x.line.color, pts: x.pts }))));
  const savedThumb = JSON.stringify(doc.thumb ?? null);
  // Each new picture is sent once, so a save still on its way is not sent again.
  const sentThumb = useRef(savedThumb);
  useEffect(() => {
    if (!editable || drag || cornerDrag || thumb === savedThumb || thumb === sentThumb.current) return;
    sentThumb.current = thumb;
    onDoc({ thumb: JSON.parse(thumb) ?? undefined });
  }, [editable, drag, cornerDrag, thumb, savedThumb, onDoc]);
  const radiusOf = (i: number): number => {
    const nb = neighbours(i);
    const most = Math.max(
      1,
      ...nb.map((n) => bundle.get(`${Math.min(i, n)}-${Math.max(i, n)}`)?.length ?? 1),
    );
    return Math.max(5, ((most - 1) * GAP) / 2 + 5);
  };
  const stationList = [...shown].map((i) => ({
    i,
    at: sp[i]!,
    // The symbols after a name take room like a few more letters.
    name:
      net.stations[i]!.name +
      " ".repeat(Math.ceil((symbolsAt(net, i, doc).length * (SYMBOL_SIZE + 2) + 4) / (nameSize * 0.56))),
    r: radiusOf(i),
    neighbours: neighbours(i).map((n) => sp[n]!),
  }));
  const fixedLabels = new Map<number, number>();
  for (const st of stationList) {
    const k = doc.labels[net.stations[st.i]!.key];
    if (k !== undefined) fixedLabels.set(st.i, k);
  }
  const labelDir = placeLabels(
    stationList,
    drawn.map((x) => x.pts),
    fixedLabels,
    nameSize,
    [0, 52, width, drawH],
  );
  const sel = selected !== null && shown.has(selected) ? selected : null;
  const shownLine = lineSel ? (lines.find((l) => l.id === lineSel.id) ?? null) : null;
  // While a station is being moved the pop-up gets out of the way, so the drawing under it stays in view;
  // it comes back next to the station where it is dropped. A plain click still opens it.
  const moving =
    drag !== null && Math.hypot(drag.at[0] - pos[drag.i]![0], drag.at[1] - pos[drag.i]![1]) > unit * 0.02;

  // The pop-up sits next to the station, in screen pixels of the drawing as shown.
  useLayoutEffect(() => {
    const measure = () => {
      const r = svgRef.current?.getBoundingClientRect();
      if (r && r.width > 0) setScale(r.width / width);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [svgRef, width, zoom, sel]);
  const wrapW = wrapRef.current?.clientWidth ?? width * scale;
  const popupStyle = (point?: Pt): React.CSSProperties => {
    const at: Pt = point ?? (sel !== null ? sp[sel]! : [0, 0]);
    const x = at[0] * scale;
    const y = at[1] * scale;
    const left = x + 18 + 320 > wrapW ? Math.max(0, x - 18 - 320) : x + 18;
    // The pop-up moves itself up to stay in view (StationPopup).
    return { left, top: Math.max(0, y - 24) };
  };

  const areaShown = (a: SchematicArea): Pt[] =>
    a.points.map((p, k) =>
      screen(cornerDrag && cornerDrag.area === a.id && cornerDrag.k === k ? cornerDrag.at : p),
    );

  return (
    <div ref={wrapRef} className="relative w-fit max-w-full">
      <ConsoleBusy label={t("schematic.title")} step={layoutState.busy ? t("results.calculating") : null} />
      {layoutState.failed != null && (
        <p role="alert" className="mb-2 text-sm text-red-800">
          {engineErrorText(layoutState.failed)}
        </p>
      )}
      <svg
        ref={svgRef}
        role="img"
        aria-label={t("schematic.diagramAria")}
        width={Math.round(width)}
        height={Math.round(height)}
        viewBox={`0 0 ${Math.round(width)} ${Math.round(height)}`}
        style={{
          ...sized(width, height, zoom),
          touchAction: drag || cornerDrag || markDrag ? "none" : undefined,
          cursor: draft ? "crosshair" : undefined,
        }}
        className="max-w-none rounded-xl bg-white shadow-sm"
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          setDrag(null);
          setCornerDrag(null);
          setMarkDrag(null);
        }}
        onClick={onBackground}
      >
        <rect width={width} height={height} fill={PAPER} />
        <clipPath id="schematic-drawing">
          <rect y={52} width={width} height={drawH - 52} />
        </clipPath>
        {waterPaths && (
          <g aria-label={t("schematic.water")} clipPath="url(#schematic-drawing)">
            <path d={waterPaths.fill} fill={WATER_FILL} fillRule="evenodd" stroke="none" />
            {waterPaths.rivers.map((r, k) => (
              <path
                key={k}
                d={r.d}
                fill="none"
                stroke={doc.riverStyle === "wide" ? WATER_FILL : WATER_LINE}
                strokeWidth={
                  doc.riverStyle === "wide" ? (r.kind === "river" ? 16 : 9) : r.kind === "river" ? 5 : 3
                }
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          </g>
        )}
        {areas.map((a) => {
          const pts = areaShown(a);
          if (pts.length < 2) return null;
          const [cx, cy] = centreOf(pts);
          return (
            <g key={a.id} clipPath="url(#schematic-drawing)">
              <path
                d={pts.map((p, k) => `${k ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("") + "Z"}
                fill={a.color}
                fillOpacity={0.1}
                stroke={a.color}
                strokeWidth={2}
                strokeDasharray={a.kind === "zone" ? "8 5" : undefined}
              />
              <text
                x={cx}
                y={cy}
                fontFamily={FONT}
                fontSize={13}
                fontWeight={700}
                fontStyle="italic"
                fill={a.color}
                textAnchor="middle"
                dominantBaseline="central"
                opacity={0.8}
              >
                {a.name}
              </text>
              {editable &&
                selectedArea === a.id &&
                pts.map((p, k) => (
                  <circle
                    key={k}
                    data-ui=""
                    data-corner=""
                    cx={p[0]}
                    cy={p[1]}
                    r={7}
                    fill={PAPER}
                    stroke={a.color}
                    strokeWidth={2.5}
                    style={{ cursor: "move" }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      (e.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(
                        e.pointerId,
                      );
                      setCornerDrag({ area: a.id, k, at: a.points[k]! });
                    }}
                  />
                ))}
            </g>
          );
        })}
        <text x={PAD / 2} y={36} fontFamily={FONT} fontSize={20} fontWeight={700} fill={INK}>
          {title}
        </text>
        {doc.subtitle && (
          <text x={PAD / 2} y={58} fontFamily={FONT} fontSize={13} fill={MUTED}>
            {doc.subtitle}
          </text>
        )}
        {doc.logo && (
          <image
            href={doc.logo.src}
            x={width - PAD / 2 - doc.logo.w}
            y={14}
            width={doc.logo.w}
            height={doc.logo.h}
            preserveAspectRatio="xMaxYMin meet"
          />
        )}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Outlines first, so a line's outline never covers the line beside it. */}
          {drawn.map(({ line: l, d }) => {
            const o = doc.lineStyles?.[l.id]?.outline ?? 0;
            return o > 0 ? <path key={`o${l.id}`} d={d} stroke={INK} strokeWidth={LINE_W + 2 * o} /> : null;
          })}
          {drawn.map(({ line: l, d, stripes }) => {
            const stroke = doc.lineStyles?.[l.id]?.stroke;
            const dash =
              stroke === "dashed"
                ? `${LINE_W} ${(LINE_W * 0.6).toFixed(1)}`
                : stroke === "dotted"
                  ? `0 ${(LINE_W * 0.85).toFixed(1)}`
                  : undefined;
            if (stripes)
              return (
                <g key={l.id} strokeLinecap={stroke === "dashed" ? "butt" : "round"} strokeDasharray={dash}>
                  <title>{l.name}</title>
                  {stripes.map((x, k) => (
                    <path key={k} d={x.d} stroke={x.color} strokeWidth={LINE_W / 2} />
                  ))}
                </g>
              );
            return (
              <path
                key={l.id}
                d={d}
                stroke={l.color}
                strokeWidth={LINE_W}
                strokeLinecap={stroke === "dashed" ? "butt" : "round"}
                strokeDasharray={
                  stroke === "dashed"
                    ? `${LINE_W * 2} ${(LINE_W * 1.2).toFixed(1)}`
                    : stroke === "dotted"
                      ? `0 ${LINE_W * 1.7}`
                      : undefined
                }
              >
                <title>{l.name}</title>
              </path>
            );
          })}
        </g>
        {/* Interchanges between separate stations: a dashed link, under the station marks. */}
        <g data-interchanges="" stroke={INK} strokeWidth={2.5} strokeDasharray="4 3" fill="none">
          {links
            .filter(([i, j]) => shown.has(i) && shown.has(j))
            .map(([i, j]) => (
              <line key={`${i}-${j}`} x1={sp[i]![0]} y1={sp[i]![1]} x2={sp[j]![0]} y2={sp[j]![1]} />
            ))}
        </g>
        {/* Wide invisible strokes to click a line and open its strip map. */}
        {!draft && (
          <g data-ui="" fill="none" strokeLinecap="round" strokeLinejoin="round">
            {drawn.flatMap(({ line: l, pts: p, at }) => {
              const route = routeOf(l);
              return route.slice(1).map((b, k) => {
                const a = route[k]!;
                const part = p.slice(at[k], (at[k + 1] ?? p.length - 1) + 1);
                const mid = part[Math.floor(part.length / 2)]!;
                const prev = part[Math.max(0, Math.floor(part.length / 2) - 1)]!;
                return (
                  <path
                    key={`${l.id}:${k}`}
                    data-line={l.id}
                    data-section={sectionKey(net.stations[a]!.key, net.stations[b]!.key)}
                    d={pathD(part, 0)}
                    stroke="transparent"
                    strokeWidth={LINE_W + 10}
                    style={{ cursor: "pointer", pointerEvents: "stroke" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(null);
                      setLineSel({
                        id: l.id,
                        a: net.stations[a]!.key,
                        b: net.stations[b]!.key,
                        names: [net.stations[a]!.name, net.stations[b]!.name],
                        at: [(mid[0] + prev[0]) / 2, (mid[1] + prev[1]) / 2],
                      });
                    }}
                  >
                    <title>{l.name}</title>
                  </path>
                );
              });
            })}
          </g>
        )}
        {[...shown].map((i) => {
          const st = net.stations[i]!;
          const at = sp[i]!;
          const here = lines.filter((l) => l.stops.includes(i));
          const modes = new Set(here.map((l) => l.layer)).size;
          const r = radiusOf(i);
          const dirK = labelDir.get(i) ?? 0;
          const [ux, uy] = LABEL_DIRS[dirK]!;
          const lx = at[0] + ux * (r + 7);
          const ly = at[1] + uy * (r + 7);
          const rot = doc.rotate?.[st.key] ?? 0;
          // A rotated name runs from the station outwards along its angle.
          const anchor = rot
            ? ux < -0.3
              ? "end"
              : "start"
            : ux > 0.3
              ? "start"
              : ux < -0.3
                ? "end"
                : "middle";
          const base = rot ? "central" : uy > 0.3 ? "hanging" : uy < -0.3 ? "auto" : "central";
          // Names of stations where modes meet are bold, as on the Berlin maps.
          const interchange = modes > 1;
          const syms = symbolsAt(net, i, doc);
          // Symbols follow the name: after it along its line, or under (above) a name below (above) the station.
          const textW = st.name.length * nameSize * 0.56;
          const step = SYMBOL_SIZE + 2;
          const symAt = (j: number): Pt => {
            if (anchor === "middle") {
              const y = ly + (uy > 0 ? nameSize + 4 + SYMBOL_SIZE / 2 : -(nameSize + 4 + SYMBOL_SIZE / 2));
              return [lx + (j - (syms.length - 1) / 2) * step, y];
            }
            const sign = anchor === "end" ? -1 : 1;
            const ang = (-rot * Math.PI) / 180;
            const d = textW + 4 + SYMBOL_SIZE / 2 + j * step;
            // Rotated names start at the station and run along their angle.
            return [lx + sign * Math.cos(ang) * d, ly + sign * Math.sin(ang) * d];
          };
          return (
            <g key={st.key}>
              {sel === i && (
                <circle data-ui="" cx={at[0]} cy={at[1]} r={r + 6} fill="#bfdbfe" opacity={0.8} />
              )}
              <StationMark
                hits={hits.get(i) ?? []}
                label={LABEL_DIRS[dirK]!}
                straight={straighten}
                shape={doc.stationShape}
                style={doc.mapStyle}
              />
              {/* What is clicked and dragged: the mark's area, not drawn. */}
              <circle
                data-station={st.key}
                cx={at[0]}
                cy={at[1]}
                r={Math.max(r, 8)}
                fill="transparent"
                stroke="none"
                style={editable ? { cursor: drag?.i === i ? "grabbing" : "grab" } : { cursor: "pointer" }}
                // While an area is drawn, a click on a station adds a corner there (it reaches the page).
                onClick={(e) => {
                  if (!draft) e.stopPropagation();
                }}
                onPointerDown={(e) => {
                  if (draft) return;
                  onSelect(i);
                  if (!editable) return;
                  e.preventDefault();
                  (e.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(e.pointerId);
                  setDrag({ i, at: world[i]! });
                }}
              >
                <title>{st.name}</title>
              </circle>
              {syms.map((id, j) => {
                const [x, y] = symAt(j);
                return (
                  <SymbolMark key={id} id={id} x={x} y={y} size={SYMBOL_SIZE} title={t(symbolLabel(id))} />
                );
              })}
              <text
                data-station={st.key}
                x={lx}
                y={ly}
                fontFamily={FONT}
                fontSize={nameSize}
                fontWeight={interchange ? 700 : 500}
                fill={INK}
                textAnchor={anchor}
                dominantBaseline={base}
                stroke={PAPER}
                strokeWidth={3}
                paintOrder="stroke"
                transform={rot ? `rotate(${-rot} ${lx} ${ly})` : undefined}
                style={{ cursor: "pointer", userSelect: "none" }}
                onClick={(e) => {
                  if (draft) return;
                  e.stopPropagation();
                  onSelect(i);
                }}
              >
                {st.name}
              </text>
            </g>
          );
        })}
        {/* Badges and icons the planner placed; without a place yet, in the middle of the map. */}
        {(doc.placed ?? []).map((m) => {
          const world = markDrag?.id === m.id ? markDrag.at : m.at;
          const [x, y] = world ? screen(world) : [width / 2, (52 + drawH) / 2];
          const l = m.kind === "badge" ? net.lines.find((n) => n.id === m.line) : null;
          if (m.kind === "badge" && !l) return null;
          const label = m.kind === "icon" ? t(symbolLabel(m.icon)) : (l?.name ?? "");
          const w = l ? Math.max(28, l.name.length * 7.5 + 14) : 22;
          return (
            <g
              key={m.id}
              data-placed={m.id}
              style={editable ? { cursor: markDrag?.id === m.id ? "grabbing" : "grab" } : undefined}
              onPointerDown={(e) => {
                if (!editable || draft) return;
                e.stopPropagation();
                e.preventDefault();
                (e.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(e.pointerId);
                setMarkDrag({ id: m.id, at: m.at ?? toWorld(e) ?? [0, 0] });
              }}
            >
              <title>{label}</title>
              {l ? (
                <>
                  <rect x={x - w / 2} y={y - 10} width={w} height={20} rx={10} fill={l.color} />
                  <text
                    x={x}
                    y={y}
                    fontFamily={FONT}
                    fontSize={12}
                    fontWeight={700}
                    fill={textOn(l.color)}
                    textAnchor="middle"
                    dominantBaseline="central"
                  >
                    {l.name}
                  </text>
                </>
              ) : (
                m.kind === "icon" && <SymbolMark id={m.icon} x={x} y={y} size={22} />
              )}
            </g>
          );
        })}
        {draft && draft.points.length > 0 && (
          <g data-ui="">
            <path
              d={draft.points
                .map(screen)
                .map((p, k) => `${k ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`)
                .join("")}
              fill="none"
              stroke="#2563eb"
              strokeWidth={2}
              strokeDasharray="6 4"
            />
            {draft.points.map(screen).map((p, k) => (
              <circle key={k} cx={p[0]} cy={p[1]} r={5} fill="#2563eb" />
            ))}
          </g>
        )}
        <g>{leg.node}</g>
      </svg>
      {sel !== null && !draft && !moving && (
        <StationPopup
          net={net}
          station={sel}
          doc={doc}
          onDoc={editable ? onDoc : undefined}
          onClose={() => onSelect(null)}
          onLine={onLine}
          style={popupStyle()}
        />
      )}
      {shownLine && lineSel && !draft && (
        <LinePopup
          line={shownLine}
          section={lineSel}
          doc={doc}
          onDoc={editable ? onDoc : undefined}
          onClose={() => setLineSel(null)}
          onLine={onLine}
          style={popupStyle(lineSel.at)}
        />
      )}
    </div>
  );
}
