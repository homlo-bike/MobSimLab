/**
 * The replay's vehicles drawn with deck.gl (ADR-0024: deck.gl for vehicles and trajectories) on the MapLibre map:
 * each vehicle where the player puts it (replay.ts `vehiclesAt`), as a dot zoomed out and to scale zoomed in, with
 * its line and number close up, and a fading trail behind it along the way it came (deck.gl `TripsLayer`). The
 * graphics card draws them, so a large fleet plays smoothly. Every vehicle of the replay is drawn at every moment:
 * the trails only show where it came from, never decide whether it is there.
 *
 * A click picks what is under it (a vehicle, or a station of the network through an invisible layer of station
 * points) and tells the player (`onPick`), which opens its pop-up; the chosen one gets a ring.
 */
import type { Map as MapLibreMap } from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { TripsLayer } from "@deck.gl/geo-layers";
import { PolygonLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import type { LonLat } from "../street-lines/types";
import type { VehicleVisuals } from "../../workspace/preferences";
import { isStreetBodyMode, type LayoutSection, vehicleLayout } from "../fleet/vehicleLayout";
import { replaySize, TO_SCALE_ZOOM, vehicleShape, vehicleState, vehiclesAt, type VehicleAt } from "./replay";
import { layoutLength, LocalFrame, pathRuns, placeAt, placeRail, placeRoad, sectionRing } from "./sections";
import type { Replay } from "./types";
import type { ReplayStation } from "./replayNetwork";
import type { ReplaySelection } from "./replayPick";
import { coarsePointer } from "../../shell/coarsePointer";

/** How long the trail behind a moving vehicle is, s of replay time. */
export const TRAIL_S = 180;

/** From this zoom each vehicle shows its line and number. */
const LABEL_ZOOM = 15;

/** The layers a click picks from, each with what its objects are. */
const PICKED = {
  "replay-dots": "vehicle",
  "replay-shapes": "vehicle",
  "replay-stations": "station",
} as const;

/** The selection ring: a white halo under a dark ring, px. */
const RING_PX = 3;
const HALO_PX = 7;

/** One vehicle's way through the replay for its trail: points and when it was there, s after the replay's start. */
export interface ReplayTrip {
  id: string;
  line: number;
  path: LonLat[];
  timestamps: number[];
}

/**
 * Purpose: each vehicle's way through the replay as a trip for the trail: out of its slot, every frame and the
 * points it passed between frames (`via`, timed by the share of the way between the two frames), back into its slot.
 * Inputs: the replay. Output: one trip per vehicle that moves; timestamps in seconds after the replay's start (small
 * numbers, as the graphics card keeps them in 32-bit floats).
 */
export function replayTrips(r: Replay): ReplayTrip[] {
  const out: ReplayTrip[] = [];
  for (const v of r.vehicles) {
    const n = Math.floor(v.s.length / 5);
    if (v.f0 < 0 || n === 0) continue;
    const path: LonLat[] = [];
    const timestamps: number[] = [];
    const add = (p: LonLat, t: number) => {
      path.push(p);
      timestamps.push(t);
    };
    const at = (i: number): LonLat => [v.s[i * 5]! / 1e5, v.s[i * 5 + 1]! / 1e5];
    const time = (frame: number) => frame * r.frame_s;
    if (v.slot_out) add(v.slot_out, time(v.f0 - 1));
    for (let i = 0; i < n; i++) {
      const via = i > 0 ? v.via?.[i] : undefined;
      if (via?.length) {
        // The points passed since the frame before, timed by how far along they are.
        const pts: LonLat[] = [at(i - 1)];
        for (let j = 0; j + 1 < via.length; j += 2) pts.push([via[j]! / 1e5, via[j + 1]! / 1e5]);
        pts.push(at(i));
        const len = pts.slice(1).map((p, j) => Math.hypot(p[0] - pts[j]![0], p[1] - pts[j]![1]));
        const total = len.reduce((a, b) => a + b, 0);
        let done = 0;
        for (let j = 1; j < pts.length - 1; j++) {
          done += len[j - 1]!;
          add(pts[j]!, time(v.f0 + i - 1) + (total > 0 ? (done / total) * r.frame_s : 0));
        }
      }
      add(at(i), time(v.f0 + i));
    }
    if (v.slot_in) add(v.slot_in, time(v.f0 + n));
    if (path.length >= 2) out.push({ id: v.id, line: v.line, path, timestamps });
  }
  return out;
}

/** Purpose: a colour as deck.gl takes it, from `#rrggbb`; grey when it cannot be read. */
export function rgb(hex: string, alpha = 255): [number, number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16), alpha] : [100, 116, 139, alpha];
}

/** One vehicle as drawn at a moment. */
interface Drawn {
  id: string;
  line: number;
  lonlat: LonLat;
  /** The outline of each of its sections, to scale (only where it is drawn to scale and in view). */
  rings: LonLat[][];
  color: [number, number, number, number];
  parked: boolean;
  label: string;
}

/** One section of a vehicle as drawn to scale. */
interface DrawnSection {
  /** The vehicle's id. */
  id: string;
  ring: LonLat[];
  color: [number, number, number, number];
}

/** A line's vehicle as the replay draws it to scale. */
interface LineLook {
  name: string;
  mode: string;
  length: number;
  width: number;
  sections: LayoutSection[];
  /** Steered on the street (trailers cut inside a turn), else every bogie on the track. */
  road: boolean;
  /** Placed by its middle (the rail engine), else by its front. */
  byMiddle: boolean;
}

/** Modes whose replay position is the middle of the vehicle (as `vehicleShape`). */
const BY_MIDDLE = new Set(["rail"]);

/**
 * The replay on a map: a deck.gl overlay over the map, made once per replay and moved to a moment with `setTime`.
 * It draws on its own canvas above the map: deck.gl 9.4 cannot draw in between the layers of MapLibre 6 yet
 * (`interleaved` reads map internals MapLibre 6 no longer has).
 */
export class ReplayDeck {
  private readonly overlay = new MapboxOverlay({ interleaved: false, layers: [] });
  private readonly trips: ReplayTrip[];
  private readonly lineColor: Map<number, string>;
  /** Each line's name, mode, vehicle size and sections, looked up once rather than for every vehicle in every frame. */
  private readonly lineOf: Map<number, LineLook>;
  /** Each vehicle's way as stretches without reversing, made when it is first drawn to scale. */
  private readonly runsOf = new Map<string, ReturnType<typeof pathRuns>>();
  private readonly tripOf: Map<string, ReplayTrip>;
  private readonly frame: LocalFrame;
  private readonly colours = new Map<string, [number, number, number, number]>();
  private last: { t: number; visuals: VehicleVisuals } | null = null;
  /**
   * Telling the draw listeners: a map move they make (a pop-up following its vehicle) is drawn once after they
   * are all told, not in the middle of telling them (`movedWhileNotifying`).
   */
  private notifying = false;
  private movedWhileNotifying = false;
  private readonly onMove = () => {
    if (this.notifying) this.movedWhileNotifying = true;
    else this.redraw();
  };
  private stations: ReplayStation[] = [];
  /** A finger rather than a mouse: larger targets to pick (read once, not every frame). */
  private readonly coarse = coarsePointer();
  private readonly drawListeners = new Set<() => void>();
  private selection: ReplaySelection | null = null;
  /** Where the selection is at the moment drawn last; null when nothing is selected or it is not in the replay. */
  private selectedPoint: LonLat | null = null;
  /** Hears each click on the map with what is under it, top first (nothing: a click on empty map). */
  onPick: ((hits: ReplaySelection[], point: { x: number; y: number }) => void) | null = null;
  private readonly onClick = (e: { point: { x: number; y: number } }) => {
    if (!this.onPick) return;
    const radius = this.coarse ? 10 : 4;
    const picked = this.overlay.pickMultipleObjects?.({
      x: e.point.x,
      y: e.point.y,
      radius,
      depth: 12,
      layerIds: Object.keys(PICKED),
    });
    const hits: ReplaySelection[] = [];
    for (const info of picked ?? []) {
      const kind = PICKED[info.layer?.id as keyof typeof PICKED];
      const id = (info.object as { id?: unknown } | null)?.id;
      if (kind && typeof id === "string") hits.push({ kind, id });
    }
    this.onPick(hits, e.point);
  };

  constructor(
    private readonly map: MapLibreMap,
    private readonly replay: Replay,
  ) {
    this.trips = replayTrips(replay);
    this.lineColor = new Map(replay.lines.map((l) => [l.index, l.color]));
    this.tripOf = new Map(this.trips.map((t) => [t.id, t]));
    this.frame = new LocalFrame(this.trips[0]?.path[0] ?? map.getCenter().toArray());
    this.lineOf = new Map(
      replay.lines.map((l) => {
        const [length, width] = replaySize(replay, l.index);
        // Replays made before sections were recorded: the usual sections of the mode at this length.
        const sections = l.sections?.length
          ? l.sections
          : vehicleLayout({ mode: l.mode, length_m: length, width_m: width }).sections;
        const look: LineLook = {
          name: l.name,
          mode: l.mode,
          length,
          width,
          sections,
          road: isStreetBodyMode(l.mode),
          byMiddle: BY_MIDDLE.has(l.mode),
        };
        return [l.index, look];
      }),
    );
    map.addControl(this.overlay);
    // Dots turn into shapes, and labels show, as the map zooms past their zoom; shapes come into view as it pans.
    map.on("moveend", this.onMove);
    map.on("click", this.onClick);
  }

  /** Purpose: hear each time the replay is drawn (a pop-up follows its vehicle); gives back how to stop. */
  onDraw(listener: () => void): () => void {
    this.drawListeners.add(listener);
    return () => this.drawListeners.delete(listener);
  }

  /** Purpose: the stations a click can pick, from the project's network (none: only vehicles are picked). */
  setStations(stations: ReplayStation[]) {
    this.stations = stations;
    this.redraw();
  }

  /** Purpose: ring the chosen vehicle or station, or none. */
  select(selection: ReplaySelection | null) {
    this.selection = selection;
    this.redraw();
  }

  /** Purpose: where the chosen vehicle or station is at the moment drawn last, for its pop-up; null when none. */
  selectedAt(): LonLat | null {
    return this.selectedPoint;
  }

  /** Purpose: the moment drawn last, s after midnight, for the pop-ups' clock; null before the first draw. */
  time(): number | null {
    return this.last?.t ?? null;
  }

  /** Purpose: the vehicle colours and delays drawn last, for the pop-ups' punctuality; null before the first draw. */
  visuals(): VehicleVisuals | null {
    return this.last?.visuals ?? null;
  }

  /** Purpose: draw again at the moment drawn last (after a pan or zoom, new stations or a new selection). */
  private redraw() {
    if (this.last) this.setTime(this.last.t, this.last.visuals);
  }

  /** Purpose: draw the vehicles and their trails at time `t` (s after midnight), coloured by `visuals`. */
  setTime(t: number, visuals: VehicleVisuals) {
    this.last = { t, visuals };
    const r = this.replay;
    const zoom = this.map.getZoom();
    const toScale = zoom >= TO_SCALE_ZOOM;
    const labels = zoom >= LABEL_ZOOM;
    const now = t - r.begin;
    const inView = toScale ? this.viewTest() : () => false;
    const drawn: Drawn[] = vehiclesAt(r, t).map((v) => {
      const state = vehicleState(v, visuals);
      const hex = state ? visuals.colors[state] : (this.lineColor.get(v.line) ?? "#d2392c");
      const line = this.lineOf.get(v.line);
      return {
        id: v.id,
        line: v.line,
        lonlat: v.lonlat,
        // The outline only where it is drawn: zoomed out every vehicle is a dot, and off screen nothing.
        rings: inView(v.lonlat, line ? layoutLength(line.sections) : 0) ? this.rings(v, now) : [],
        // A parked vehicle without stop times keeps its line's colour, faded, as before.
        color: this.colour(hex, !state && v.parked ? 115 : 255),
        parked: v.parked,
        label: labels ? `${line?.name ?? ""} ${v.number}`.trim() : "",
      };
    });
    const dotPx = Math.max(3, Math.min(12, 3 + (zoom - 12)));
    const sel = this.selection;
    const selVehicle = sel?.kind === "vehicle" ? drawn.find((d) => d.id === sel.id) : undefined;
    const selStation = sel?.kind === "station" ? this.stations.find((s) => s.id === sel.id) : undefined;
    this.selectedPoint = selVehicle?.lonlat ?? selStation?.at ?? null;
    // To scale, the ring goes round the whole vehicle; zoomed out, round its dot or the station.
    const selLine = selVehicle ? this.lineOf.get(selVehicle.line) : undefined;
    const ringM = toScale && selLine ? layoutLength(selLine.sections) / 2 + 3 : 0;
    const ringMinPx = selStation ? 12 : dotPx + 5;
    const ring = this.selectedPoint
      ? [
          { at: this.selectedPoint, color: [255, 255, 255, 230] as const, width: HALO_PX },
          { at: this.selectedPoint, color: [15, 23, 42, 255] as const, width: RING_PX },
        ]
      : [];
    const shapes: DrawnSection[] = toScale
      ? drawn.flatMap((d) => d.rings.map((ring) => ({ id: d.id, ring, color: d.color })))
      : [];
    this.overlay.setProps({
      layers: [
        new TripsLayer<ReplayTrip>({
          id: "replay-trails",
          data: this.trips,
          getPath: (d) => d.path,
          getTimestamps: (d) => d.timestamps,
          getColor: (d) => rgb(this.lineColor.get(d.line) ?? "#64748b", 150),
          currentTime: now,
          trailLength: TRAIL_S,
          fadeTrail: true,
          capRounded: true,
          jointRounded: true,
          widthUnits: "pixels",
          getWidth: 3,
        }),
        // The stations a click picks, drawn invisibly: the network map below shows them.
        new ScatterplotLayer<ReplayStation>({
          id: "replay-stations",
          data: this.stations,
          pickable: true,
          getPosition: (d) => d.at,
          getFillColor: [0, 0, 0, 0],
          stroked: false,
          radiusUnits: "pixels",
          getRadius: this.coarse ? 16 : 10,
        }),
        // The layer not shown at this zoom gets no vehicles: deck.gl rebuilds a hidden layer's buffers too, and
        // cutting the outlines of thousands of vehicles into triangles every frame is what slowed a large replay.
        new ScatterplotLayer<Drawn>({
          id: "replay-dots",
          data: toScale ? [] : drawn,
          visible: !toScale,
          pickable: true,
          getPosition: (d) => d.lonlat,
          getFillColor: (d) => d.color,
          getLineColor: [255, 255, 255, 255],
          stroked: true,
          lineWidthUnits: "pixels",
          getLineWidth: 1.5,
          radiusUnits: "pixels",
          // As the old dots: 3 px at zoom 12, 7 px at 16.
          getRadius: dotPx,
          updateTriggers: { getRadius: zoom },
        }),
        new PolygonLayer<DrawnSection>({
          id: "replay-shapes",
          data: shapes,
          visible: toScale,
          pickable: true,
          getPolygon: (d) => d.ring,
          getFillColor: (d) => d.color,
          getLineColor: [255, 255, 255, 255],
          stroked: true,
          lineWidthUnits: "pixels",
          getLineWidth: 1,
        }),
        new ScatterplotLayer<(typeof ring)[number]>({
          id: "replay-selection",
          data: ring,
          getPosition: (d) => d.at,
          filled: false,
          stroked: true,
          getLineColor: (d) => [...d.color],
          lineWidthUnits: "pixels",
          getLineWidth: (d) => d.width,
          radiusUnits: "meters",
          getRadius: ringM,
          radiusMinPixels: ringMinPx,
          updateTriggers: { getRadius: ringM },
        }),
        new TextLayer<Drawn>({
          id: "replay-labels",
          data: labels ? drawn.filter((d) => !d.parked) : [],
          getPosition: (d) => d.lonlat,
          getText: (d) => d.label,
          getSize: 11,
          getColor: [15, 23, 42, 255],
          getPixelOffset: [0, 14],
          getTextAnchor: "middle",
          getAlignmentBaseline: "top",
          outlineWidth: 2,
          outlineColor: [255, 255, 255, 255],
          fontFamily: "system-ui, sans-serif",
          fontSettings: { sdf: true },
        }),
      ],
    });
    this.notifying = true;
    this.movedWhileNotifying = false;
    try {
      for (const f of this.drawListeners) f();
    } finally {
      this.notifying = false;
    }
    // Drawn again for the new view (what is in view, to scale), once; a follower does not move again.
    if (this.movedWhileNotifying) {
      this.movedWhileNotifying = false;
      this.redraw();
    }
  }

  /** Purpose: a colour as deck.gl takes it, read once per colour instead of once per vehicle and frame. */
  private colour(hex: string, alpha: number): [number, number, number, number] {
    const key = `${hex}/${alpha}`;
    let c = this.colours.get(key);
    if (!c) this.colours.set(key, (c = rgb(hex, alpha)));
    return c;
  }

  /**
   * Purpose: whether a vehicle at a point, `lengthM` long, may be on screen: within half a screen around it plus
   * its length, so a long train whose middle is off screen still shows the part that is on it.
   */
  private viewTest(): (p: LonLat, lengthM: number) => boolean {
    const b = this.map.getBounds();
    const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const [dx, dy] = [(e - w) / 2, (n - s) / 2];
    const mLat = 1 / 111_320;
    const mLon = mLat / Math.max(0.01, Math.cos((((s + n) / 2) * Math.PI) / 180));
    return (p, lengthM) =>
      p[0] >= w - dx - lengthM * mLon &&
      p[0] <= e + dx + lengthM * mLon &&
      p[1] >= s - dy - lengthM * mLat &&
      p[1] <= n + dy + lengthM * mLat;
  }

  /**
   * Purpose: a vehicle's outline to scale at `now` (s after the replay's start): each of its sections on the way it
   * drives, bending at its joints; one straight shape for a vehicle that never moves or a line not listed.
   */
  private rings(v: VehicleAt, now: number): LonLat[][] {
    const line = this.lineOf.get(v.line);
    if (!line) {
      const [length, width] = replaySize(this.replay, v.line);
      return [vehicleShape(v.lonlat, v.heading, length, width, undefined)];
    }
    let runs = this.runsOf.get(v.id);
    if (!runs) {
      const trip = this.tripOf.get(v.id);
      runs = trip ? pathRuns(trip, this.frame) : [];
      this.runsOf.set(v.id, runs);
    }
    const at = placeAt(runs, now);
    if (!at) return [vehicleShape(v.lonlat, v.heading, line.length, line.width, line.mode)];
    const front = at.s + (line.byMiddle ? layoutLength(line.sections) / 2 : 0);
    const placed = line.road
      ? placeRoad(at.run, front, line.sections)
      : placeRail(at.run, front, line.sections);
    return placed.map((p) => sectionRing(p, this.frame));
  }

  /** Purpose: take the replay off the map. */
  remove() {
    this.map.off("moveend", this.onMove);
    this.map.off("click", this.onClick);
    this.map.removeControl(this.overlay);
  }
}
