import { ScenarioField } from "../scenarios/ScenarioField";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MessageKey } from "../../i18n/en";
import { type Translate, type TranslatePlural, useI18n } from "../../i18n/i18n";
import { fetchStreetTile, loadStreetInfos } from "../street-lines/engine";
import type { TileFetcher } from "../street-lines/types";
import { DEFAULT_SERVICE_DAY, projectServiceDay } from "../journey-planner/network";
import { useStreetLayout } from "../street-layout/useStreetLayout";
import { CrossSection } from "./CrossSection";
import { SectionEditor } from "./SectionEditor";
import { ObjectComments } from "../comments/Comments";
import { junctionCommentId } from "../comments/MapComments";
import { sectionsFromInfo, sectionsFromLanes } from "./sections";
import { toggleSelection } from "./selection";
import { useShiftClickSelect } from "../../map/shiftClick";
import {
  LANE_MIN_ZOOM,
  type LaneEngineLoader,
  type LaneKind,
  type LaneProfile,
  type JunctionGeometry,
  loadLaneEngine,
  type TrafficSide,
} from "./lanes";
import {
  drawJunctions,
  drawStreets,
  ensureLayers,
  JUNCTION_LAYER,
  junctionKey,
  LANE_COLOR,
  HIT_LAYER,
  PRIORITY_COLOR,
  removeLayers,
  selectJunction,
  selectStreet,
  SIGNAL_JUNCTION_COLOR,
} from "./mapLayers";
import type { DelayShares } from "../street-lines/types";
import {
  CLASS_LABEL,
  controlOf,
  DEFAULT_DELAYS,
  defaultMain,
  effective,
  type JunctionPatch,
  junctionSetupOf,
  MAX_PEAK_CARS,
  osmTrafficLanes,
  parsePeakCars,
  peakCarsDefault,
  priorityCrossingsOf,
  setJunction,
  storedControl,
  upsert,
  type Verdict,
  verdicts,
} from "./model";
import type {
  JunctionControl,
  JunctionPriority,
  JunctionSetup,
  StreetInfo,
  StreetInfoLoader,
  StreetSetup,
} from "./types";
import { reroutedLines, type Reroute } from "./reroutes";
import type { LineView, LonLat } from "../street-lines/types";
import { useConsoleMessage } from "../../shell/messageConsole";
import { central } from "../road-sim/params";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { SavedStreetLine } from "../street-lines/saved";
import { CorridorForm, CorridorList } from "../signal-plan/CorridorPanel";
import { approachesOf } from "../signal-plan/inputs";
import type { SignalCorridor } from "../signal-plan/types";
import { bearingOf, CountForm } from "../traffic-counts/CountPanel";
import type { TrafficCountsDoc } from "../traffic-counts/types";
import { MAP_CURSOR, setMapCursor, useCursorOwner } from "../../map/mapCursor";

const NO_COUNTS: TrafficCountsDoc = { counts: [] };

interface Props {
  /** The map; `null` until it has loaded. */
  map: MapLibreMap | null;
  /** Where the side panel renders; inline when `null`. */
  panel?: HTMLElement | null;
  /** The project's street setups. */
  setups: readonly StreetSetup[];
  /** Told about every change. */
  onChange: (setups: StreetSetup[]) => void;
  /** The project's junction setups: traffic lights given to or taken from junctions. */
  junctions?: readonly JunctionSetup[];
  /** Told about every change of the junction setups. */
  onJunctionsChange?: (junctions: JunctionSetup[]) => void;
  /** Whether the planner may change setups (view-only projects only look). */
  editable?: boolean;
  /** The project's delays in traffic (Project preferences), for the reliability texts. */
  delays?: DelayShares;
  /** Street tile loader (OSM XML); tests inject a fake. */
  fetchTile?: TileFetcher;
  /** Street parser loader; tests inject a fake. */
  loadInfos?: StreetInfoLoader;
  /** Lane engine loader (osm2streets, ADR-0047); tests inject a fake. */
  loadLanes?: LaneEngineLoader;
  /** The side traffic drives on (Project preferences, `street.driving_side`), for the lanes. */
  trafficSide?: TrafficSide;
  /** The project's saved street lines, to warn before a change sends one round a street. */
  streetLines?: readonly { name: string; view: LineView }[];
  /** The project's signal corridors (#282). */
  corridors?: readonly SignalCorridor[];
  /** Told about every change of the corridors. */
  onCorridorsChange?: (corridors: SignalCorridor[]) => void;
  /** The street lines a corridor's green wave may follow. */
  corridorLines?: readonly Pick<SavedStreetLine, "id" | "name" | "view" | "timing">[];
  /** The project's own values (Project preferences), for the corridors' plans. */
  prefs?: PreferencesDoc["values"];
  /**
   * Whether the Streets view is open: off, the streets stay drawn (so switching views does not draw them again)
   * but nothing is selected and the panel is not shown.
   */
  active?: boolean;
  /** The project's traffic counts and uploaded car matrix (#286). */
  counts?: TrafficCountsDoc;
  /** Told about every change of the counts; absent: read only. */
  onCountsChange?: (doc: TrafficCountsDoc) => void;
}

const NO_LINES: readonly { name: string; view: LineView }[] = [];

const NO_JUNCTIONS: readonly JunctionSetup[] = [];
const NO_CORRIDORS: readonly SignalCorridor[] = [];
const NO_CORRIDOR_LINES: readonly Pick<SavedStreetLine, "id" | "name" | "view" | "timing">[] = [];

/** A junction tapped on the map (from the lane shapes): its OSM nodes and ways, and OSM's lights. */
interface PickedJunction {
  key: string;
  nodes: number[];
  ways: number[];
  /** Whether OSM maps traffic lights here. */
  osmSignals: boolean;
  lonlat: LonLat;
}

/** Purpose: the middle of a junction shape (the mean of its ring's points). */
function middle(ring: readonly number[]): LonLat {
  let x = 0;
  let y = 0;
  const n = Math.max(1, Math.floor(ring.length / 2));
  for (let i = 0; i + 1 < ring.length; i += 2) {
    x += ring[i]!;
    y += ring[i + 1]!;
  }
  return [x / n, y / n];
}

/** Clears every lane setting: the street keeps OSM's lanes (traffic peaks stay). */
const OSM_LANES: Partial<StreetSetup> = {
  sections: null,
  oneway: null,
  traffic_lanes: null,
  bus_lane: null,
  bike_lane: null,
  separated: null,
  tram: null,
};

const WHO: Record<Verdict["who"], MessageKey> = {
  Cars: "setup.who.cars",
  Buses: "setup.who.buses",
  Trams: "setup.who.trams",
  Cyclists: "setup.who.cyclists",
};

const LEVEL_STYLE: Record<Verdict["level"], { mark: string; cls: string }> = {
  ok: { mark: "✓", cls: "bg-emerald-100 text-emerald-800" },
  info: { mark: "i", cls: "bg-blue-100 text-blue-800" },
  warning: { mark: "!", cls: "bg-amber-100 text-amber-900" },
};

/**
 * Purpose: the street setup tool in the GIS tab. Streets on screen load from OpenStreetMap and are drawn
 * by transit priority; tapping one opens its setup: general traffic lanes, bus lane, bike lane, separation
 * from the traffic, and how a tram shares it. The setup overrides OSM for bus running times and the
 * reliability and safety checks of the street line tool and the railway editor.
 * From zoom 16 the streets are drawn lane by lane, with their junctions (ADR-0047).
 * Side effects: adds layers and a tap handler to the map while mounted; fetches street tiles; runs the
 * lane engine in a Web Worker.
 */
export function StreetSetupEditor({
  map,
  panel = null,
  setups,
  onChange,
  junctions = NO_JUNCTIONS,
  onJunctionsChange,
  editable = true,
  delays = DEFAULT_DELAYS,
  fetchTile = fetchStreetTile,
  loadInfos = loadStreetInfos,
  loadLanes = loadLaneEngine,
  trafficSide = "right",
  streetLines = NO_LINES,
  corridors = NO_CORRIDORS,
  onCorridorsChange,
  corridorLines = NO_CORRIDOR_LINES,
  prefs,
  counts = NO_COUNTS,
  onCountsChange,
  active = true,
}: Props) {
  // Streets selected on the map (Shift, Ctrl or Cmd adds one), in the order they were tapped; one shows its own
  // panel, several the settings they share.
  const [streets, setStreets] = useState<number[]>([]);
  const selected = streets.length === 1 ? streets[0]! : null;
  const setSelected = (way: number | null) => setStreets(way === null ? [] : [way]);
  // Junctions selected on the map (one or more), in the order they were tapped.
  const [picked, setPicked] = useState<PickedJunction[]>([]);
  // The signal corridor whose panel is open.
  const [openCorridor, setOpenCorridor] = useState<string | null>(null);
  const corridor = corridors.find((c) => c.id === openCorridor) ?? null;
  const hoverOwner = useCursorOwner();
  const { t, tn } = useI18n();

  // The streets on screen, drawn as every map tab draws them (features/street-layout), with the setups as they
  // are edited here; the lanes drawn last give the cross-section and the junctions to tap.
  const { infos, drawn, note, error, laneError } = useStreetLayout(map, {
    setups,
    junctions,
    trafficSide,
    fetchTile,
    loadInfos,
    loadLanes,
  });

  useEffect(() => {
    if (!map) return;
    ensureLayers(map);
    return () => removeLayers(map);
  }, [map]);

  // The streets and junctions drawn, to tap and highlight.
  useEffect(() => {
    if (map) drawStreets(map, infos.values());
  }, [map, infos]);
  useEffect(() => {
    if (map) drawJunctions(map, drawn?.g ?? null);
  }, [map, drawn]);

  useEffect(() => {
    if (map) selectStreet(map, streets);
  }, [map, streets, infos]);

  useEffect(() => {
    if (map)
      selectJunction(
        map,
        corridor ? corridor.junctions.map((j) => junctionKey(j.nodes)) : picked.map((j) => j.key),
      );
  }, [map, picked, drawn, corridor]);

  // Shift-click adds junctions and streets to the selection, so box zoom must not take Shift.
  useShiftClickSelect(map);
  // Tap a junction (from zoom 16, where they are drawn) or a street to select it; tap elsewhere to close.
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  // Another view open: nothing stays selected.
  useEffect(() => {
    if (active) return;
    setStreets([]);
    setPicked([]);
    setOpenCorridor(null);
  }, [active]);
  useEffect(() => {
    if (!map || !active) return;
    const onClick = (ev: MapMouseEvent) => {
      setOpenCorridor(null);
      const hit = junctionHit(ev.point);
      const key = hit?.properties?.key;
      const j =
        typeof key === "string"
          ? drawnRef.current?.g?.junctions.find((x) => junctionKey(x.nodes) === key)
          : null;
      if (j) {
        setSelected(null);
        const item: PickedJunction = {
          key: junctionKey(j.nodes),
          nodes: j.nodes,
          ways: j.ways,
          osmSignals: j.signals,
          lonlat: middle(j.ring),
        };
        // Selections latch: a click adds a junction, a second click on it takes it out again.
        setPicked((p) => toggleSelection(p, item, (x) => x.key, true));
        return;
      }
      setPicked([]);
      const way = streetHit(ev.point);
      if (way === null) setStreets([]);
      // Selections latch: a click adds a street, a second click on it takes it out again.
      else setStreets((w) => toggleSelection(w, way, (x) => x, true));
    };
    // The junction drawn under a point (a few pixels round it), or undefined.
    const junctionHit = (pt: { x: number; y: number }) =>
      map.getLayer(JUNCTION_LAYER)
        ? map
            .queryRenderedFeatures(
              [
                [pt.x - 6, pt.y - 6],
                [pt.x + 6, pt.y + 6],
              ],
              { layers: [JUNCTION_LAYER] },
            )
            .find((f) => f.properties?.crossing)
        : undefined;
    // The street (OpenStreetMap way) drawn near a point, or null.
    const streetHit = (pt: { x: number; y: number }): number | null => {
      if (!map.getLayer(HIT_LAYER)) return null;
      const way = map.queryRenderedFeatures(
        [
          [pt.x - 12, pt.y - 12],
          [pt.x + 12, pt.y + 12],
        ],
        { layers: [HIT_LAYER] },
      )[0]?.properties?.way;
      return typeof way === "number" ? way : null;
    };
    // A hand points at what a click selects, instead of the map's grab hand.
    const onMove = (ev: MapMouseEvent) => {
      const over = junctionHit(ev.point) || streetHit(ev.point) !== null;
      setMapCursor(map, hoverOwner, "hover", over ? MAP_CURSOR.pointer : null);
    };
    map.on("click", onClick);
    map.on("mousemove", onMove);
    return () => {
      map.off("click", onClick);
      map.off("mousemove", onMove);
      setMapCursor(map, hoverOwner, "hover", null);
    };
  }, [map, active, hoverOwner]);

  const setupOf = (way: number) => setups.find((s) => s.way === way);
  // A change that would send saved bus lines round a street waits here until the planner confirms it.
  const [pending, setPending] = useState<{ next: StreetSetup[]; hits: Reroute[] } | null>(null);
  const commit = (next: StreetSetup[]) => {
    const hits = reroutedLines(setups, next, infos, streetLines);
    if (hits.length > 0) setPending({ next, hits });
    else onChange(next);
  };
  const info = selected !== null ? infos.get(selected) : undefined;
  const setup = info ? setupOf(info.way) : undefined;
  // Real lanes only when built with the setups as they are now; until then the typical cross-section.
  const profile =
    info && drawn?.setups === setups ? drawn.g?.roads.find((r) => r.way === info.way)?.lanes : undefined;

  const change = (patch: Partial<StreetSetup>) => {
    if (!info) return;
    const mid = info.coords[Math.floor(info.coords.length / 2)]!;
    const base: StreetSetup = setup ?? { way: info.way };
    commit(upsert(setups, { ...base, ...patch, way: info.way, name: info.name, at: mid }));
  };

  /** The same change on every selected street whose shape has loaded. */
  const changeAll = (patch: Partial<StreetSetup>) => {
    let next: StreetSetup[] = [...setups];
    for (const way of streets) {
      const i = infos.get(way);
      if (!i) continue;
      const mid = i.coords[Math.floor(i.coords.length / 2)]!;
      const base: StreetSetup = next.find((s) => s.way === way) ?? { way };
      next = upsert(next, { ...base, ...patch, way, name: i.name, at: mid });
    }
    commit(next);
  };

  const show = (s: StreetSetup) => {
    setSelected(s.way);
    if (map && s.at) map.easeTo({ center: s.at, zoom: Math.max(map.getZoom(), 16) });
  };

  const junctionName = (ways: readonly number[]) =>
    [...new Set(ways.map((w) => infos.get(w)?.name).filter((n): n is string => !!n))].slice(0, 3).join(" / ");
  const nameOf = (j: PickedJunction) =>
    junctionName(j.ways) || junctionSetupOf(junctions, j.nodes)?.name || "";
  /**
   * A saved junction's name from the streets on the map now (its drawn shape gives its streets), so a
   * junction set up before its streets had loaded, or whose streets were renamed, is listed by name; else
   * the name it was saved with.
   */
  const savedName = (j: JunctionSetup) => {
    const shape = drawn?.g?.junctions.find((x) => x.nodes.some((n) => j.nodes.includes(n)));
    return (shape && junctionName(shape.ways)) || j.name || "";
  };
  // A junction saved without its streets' names (set up before they had loaded) gets them once its streets are
  // drawn, so the list names it after a reload too. Names already saved are left as they are.
  useEffect(() => {
    if (!editable || !onJunctionsChange || !drawn?.g) return;
    const shapes = drawn.g.junctions;
    let found = false;
    const next = junctions.map((j) => {
      if (j.name) return j;
      const shape = shapes.find((x) => x.nodes.some((n) => j.nodes.includes(n)));
      const names = shape
        ? [...new Set(shape.ways.map((w) => infos.get(w)?.name).filter((n): n is string => !!n))]
        : [];
      if (!names.length) return j;
      found = true;
      return { ...j, name: names.slice(0, 3).join(" / ") };
    });
    if (found) onJunctionsChange(next);
  }, [editable, onJunctionsChange, drawn, infos, junctions]);

  // A corridor junction's streets (lanes and cars coming in) follow the street layout as it is drawn now, so the
  // plan follows the setups; junctions not drawn keep what they had.
  useEffect(() => {
    if (!editable || !onCorridorsChange || !drawn?.g || drawn.setups !== setups || !corridors.length) return;
    const g = drawn.g;
    let changed = false;
    const next = corridors.map((c) => {
      let own = false;
      const js = c.junctions.map((j) => {
        const shape = g.junctions.find((x) => x.nodes.some((n) => j.nodes.includes(n)));
        if (!shape?.approaches?.length) return j;
        const approaches = approachesOf(shape, g, infos, setups);
        if (JSON.stringify(approaches) === JSON.stringify(j.approaches)) return j;
        own = true;
        return { ...j, approaches };
      });
      if (!own) return c;
      changed = true;
      return { ...c, junctions: js };
    });
    if (changed) onCorridorsChange(next);
  }, [editable, onCorridorsChange, drawn, setups, infos, corridors]);

  /** A new corridor of the selected junctions, in the order they were picked, opened. */
  const makeCorridor = () => {
    if (!onCorridorsChange || picked.length < 2) return;
    const g = drawn?.g;
    const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const made: SignalCorridor = {
      id,
      name: t("corridor.newName", { n: corridors.length + 1 }),
      junctions: picked.map((j) => {
        const shape = shapeOf(j);
        const name = nameOf(j);
        return {
          nodes: j.nodes,
          lonlat: j.lonlat,
          ...(name ? { name } : {}),
          approaches: shape && g ? approachesOf(shape, g, infos, setups) : [],
        };
      }),
      wave: "cars",
      weight_a: 0.5,
      on: true,
    };
    onCorridorsChange([...corridors, made]);
    setPicked([]);
    setOpenCorridor(id);
  };

  /** The drawn shape of a selected junction (its streets, OSM's control and the street ends), once drawn. */
  const shapeOf = (j: { nodes: readonly number[] }): JunctionGeometry | undefined =>
    drawn?.g?.junctions.find((x) => x.nodes.some((n) => j.nodes.includes(n)));
  const classOf = (way: number) => infos.get(way)?.class;
  /**
   * The control, main road or crossings of every selected junction at once. A two-way stop set without a main road
   * gets the biggest streets there, so the map and the road simulation agree on it.
   */
  const changeJunctions = (patch: JunctionPatch) => {
    if (!picked.length || !onJunctionsChange) return;
    // Names found since the junctions were saved go along with the change.
    let list: JunctionSetup[] = junctions.map((j) => {
      const name = savedName(j);
      return name && name !== j.name ? { ...j, name } : j;
    });
    for (const j of picked) {
      const name = nameOf(j);
      let own = patch;
      if (patch.control === "two_way_stop" && patch.main === undefined) {
        const had = junctionSetupOf(list, j.nodes)?.main;
        const ends = shapeOf(j)?.approaches ?? [];
        own = { ...patch, main: had?.length ? had : ends.length ? defaultMain(ends, classOf) : null };
      }
      list = setJunction(list, { nodes: j.nodes, lonlat: j.lonlat, ...(name ? { name } : {}) }, own);
    }
    onJunctionsChange(list);
  };
  const showJunction = (j: JunctionSetup) => {
    setSelected(null);
    setPicked([
      {
        key: junctionKey(j.nodes),
        nodes: j.nodes,
        ways: [],
        osmSignals: false,
        lonlat: j.lonlat,
      },
    ]);
    if (map) map.easeTo({ center: j.lonlat, zoom: Math.max(map.getZoom(), LANE_MIN_ZOOM + 1) });
  };
  // A junction chosen from the list: its streets and OSM's lights once its shape is drawn.
  useEffect(() => {
    if (!picked.some((p) => !p.ways.length)) return;
    const shapes = drawn?.g?.junctions ?? [];
    let found = false;
    const next = picked.map((p) => {
      if (p.ways.length) return p;
      const j = shapes.find((x) => x.nodes.some((n) => p.nodes.includes(n)));
      if (!j) return p;
      found = true;
      return {
        key: junctionKey(j.nodes),
        nodes: j.nodes,
        ways: j.ways,
        osmSignals: j.signals,
        lonlat: middle(j.ring),
      };
    });
    if (found) setPicked(next);
  }, [drawn, picked]);

  const listed = useMemo(
    () => [...setups].sort((a, b) => (a.name || "").localeCompare(b.name || "") || a.way - b.way),
    [setups],
  );

  // With the message console on (App settings), these are lines there instead of notes in the panel.
  useConsoleMessage("error", t("setup.title"), error);
  useConsoleMessage("warning", t("setup.title"), error ? null : laneError);
  useConsoleMessage("system", t("setup.title"), error ? null : note);
  const body = (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-6 md:px-5">
      <h2 className="text-lg font-semibold">{t("setup.title")}</h2>

      {pending && (
        <div
          role="alertdialog"
          aria-label={t("setup.reroute.title")}
          className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          <p className="font-medium">{t("setup.reroute.title")}</p>
          <ul className="list-disc ps-5">
            {pending.hits.map((h) => (
              <li key={`${h.line}-${h.way}`}>
                {t("setup.reroute.item", { line: h.line, street: h.street || t("setup.unnamedLower") })}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn min-h-11"
              onClick={() => {
                onChange(pending.next);
                setPending(null);
              }}
            >
              {t("setup.reroute.save")}
            </button>
            <button type="button" className="btn min-h-11" onClick={() => setPending(null)}>
              {t("setup.reroute.cancel")}
            </button>
          </div>
        </div>
      )}

      {corridor ? (
        <CorridorForm
          corridor={corridor}
          lines={corridorLines}
          prefs={prefs}
          editable={editable && !!onCorridorsChange}
          onChange={(c) => onCorridorsChange?.(corridors.map((x) => (x.id === c.id ? c : x)))}
          onDelete={() => {
            onCorridorsChange?.(corridors.filter((x) => x.id !== corridor.id));
            setOpenCorridor(null);
          }}
          onClose={() => setOpenCorridor(null)}
        />
      ) : picked.length > 0 ? (
        <JunctionForm
          picked={picked.map((j) => {
            const shape = shapeOf(j);
            const setup = junctionSetupOf(junctions, j.nodes);
            const osmControl = shape?.osm_control ?? (j.osmSignals ? "signals" : "none");
            const control = controlOf(setup, osmControl);
            const ends = shape?.approaches ?? [];
            const streets = new Map<string, number[]>();
            for (const a of ends) {
              const label = infos.get(a.way)?.name || t("setup.streetNum", { way: a.way });
              const ways = streets.get(label) ?? [];
              if (!ways.includes(a.way)) ways.push(a.way);
              streets.set(label, ways);
            }
            return {
              key: j.key,
              name: nameOf(j),
              osmControl,
              osmZebra: shape?.osm_zebra ?? false,
              control,
              crossings: priorityCrossingsOf(setup, shape?.osm_zebra ?? false),
              main:
                control === "two_way_stop"
                  ? setup?.main?.length
                    ? setup.main
                    : defaultMain(ends, classOf)
                  : [],
              streets: [...streets].map(([label, ways]) => ({ label, ways })),
              known: j.ways.length > 0,
              setup,
            };
          })}
          editable={editable && !!onJunctionsChange}
          onSet={changeJunctions}
          onUnselect={(key) => setPicked((p) => p.filter((j) => j.key !== key))}
          onClose={() => setPicked([])}
          corridor={
            picked.length >= 2 && editable && onCorridorsChange
              ? {
                  ok: picked.every(
                    (j) =>
                      controlOf(
                        junctionSetupOf(junctions, j.nodes),
                        shapeOf(j)?.osm_control ?? (j.osmSignals ? "signals" : "none"),
                      ) === "signals",
                  ),
                  make: makeCorridor,
                }
              : null
          }
        />
      ) : streets.length > 1 ? (
        <MultiStreetForm
          rows={streets.map((way) => ({
            way,
            name: infos.get(way)?.name ?? setupOf(way)?.name ?? "",
            setup: setupOf(way),
            loaded: infos.has(way),
          }))}
          editable={editable}
          onPatch={changeAll}
          onCopyLayout={(from) => {
            const sections = setupOf(from)?.sections;
            if (sections) changeAll({ ...OSM_LANES, sections });
          }}
          onReset={() => commit(setups.filter((s) => !streets.includes(s.way)))}
          onUnselect={(way) => setStreets((w) => w.filter((x) => x !== way))}
          onClose={() => setStreets([])}
        />
      ) : info ? (
        <StreetForm
          info={info}
          setup={setup}
          lanes={profile}
          editable={editable}
          delays={delays}
          onPatch={change}
          onReset={() => commit(setups.filter((s) => s.way !== info.way))}
          onClose={() => setSelected(null)}
        />
      ) : selected !== null ? (
        <p className="text-sm text-slate-600">{t("setup.moveToLoad")}</p>
      ) : (
        <p className="rounded-xl border border-dashed border-slate-300 px-3.5 py-3 text-sm text-slate-600">
          {t("setup.noneSelected")}
        </p>
      )}

      {!corridor && info && streets.length === 1 && (
        <CountForm
          key={`way-${info.way}`}
          target={{
            kind: "street",
            name: info.name,
            way: info.way,
            lonlat: info.coords[Math.floor(info.coords.length / 2)] ?? info.coords[0]!,
            directions: (() => {
              const c = info.coords;
              const fwd = Math.round(bearingOf(c[0]!, c[c.length - 1]!));
              return info.oneway ? [fwd] : [fwd, (fwd + 180) % 360];
            })(),
          }}
          counts={counts.counts}
          editable={editable && !!onCountsChange}
          onChange={(next) => onCountsChange?.({ ...counts, counts: next })}
        />
      )}
      {/* The scenarios of the street's setup, once the street has one. */}
      {!corridor && info && streets.length === 1 && setup && (
        <ScenarioField object={{ kind: "street-setups", list: "setups", key: String(info.way) }} />
      )}
      {/* Comments on the street (its OpenStreetMap way), kept with its point so they outlast new map data. */}
      {!corridor && info && streets.length === 1 && (
        <ObjectComments
          key={`comments-${info.way}`}
          type="street"
          id={info.way}
          place={{ at: middleOf(info), label: info.name || t("setup.streetNum", { way: info.way }) }}
        />
      )}
      {/* The scenarios of the junction's setup, once the junction has one. */}
      {!corridor &&
        picked.length === 1 &&
        (() => {
          const own = junctionSetupOf(junctions, picked[0]!.nodes);
          return own ? (
            <ScenarioField object={{ kind: "junction-setups", list: "setups", key: own.nodes.join(",") }} />
          ) : null;
        })()}
      {/* Comments on the junction (its OSM nodes), kept with its point. */}
      {!corridor && picked.length === 1 && (
        <ObjectComments
          key={`comments-${picked[0]!.key}`}
          type="junction"
          id={junctionCommentId(picked[0]!.nodes)}
          place={{
            at: [picked[0]!.lonlat[0], picked[0]!.lonlat[1]],
            label: nameOf(picked[0]!) || t("comments.kind.junction"),
          }}
        />
      )}
      {!corridor && picked.length === 1 && (
        <CountForm
          key={`junction-${picked[0]!.key}`}
          target={{
            kind: "junction",
            name: nameOf(picked[0]!),
            nodes: picked[0]!.nodes,
            lonlat: picked[0]!.lonlat,
            directions: [],
          }}
          counts={counts.counts}
          editable={editable && !!onCountsChange}
          onChange={(next) => onCountsChange?.({ ...counts, counts: next })}
        />
      )}

      {streets.length <= 1 && picked.length === 0 && (
        <p className="text-xs text-slate-500">{t("layout.setup.latchHint")}</p>
      )}

      {/* The legend is a section of its own, folded away until opened. */}
      <details className="group">
        <summary className="cursor-pointer text-xs font-semibold tracking-wider text-slate-500 uppercase">
          {t("setup.legend")}
        </summary>
        <div className="mt-2">
          <Legend />
        </div>
      </details>

      <section aria-label={t("setup.listLabel")}>
        <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
          {t("setup.listTitle", { count: setups.length })}
        </h3>
        {listed.length === 0 ? (
          <p className="mt-1 text-sm text-slate-600">{t("setup.listEmpty")}</p>
        ) : (
          <ul className="mt-1 flex flex-col">
            {listed.map((s) => (
              <li key={s.way}>
                <button
                  type="button"
                  onClick={() => show(s)}
                  aria-current={streets.includes(s.way) ? "true" : undefined}
                  className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-start hover:bg-slate-100 aria-[current=true]:bg-amber-50"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {s.name || t("setup.streetNum", { way: s.way })}
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">{summary(s, t, tn)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">{t("setup.saved")}</p>
      </section>

      <section aria-label={t("setup.junction.listTitle", { count: junctions.length })}>
        <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
          {t("setup.junction.listTitle", { count: junctions.length })}
        </h3>
        {junctions.length === 0 ? (
          <p className="mt-1 text-sm text-slate-600">
            {t("setup.junction.listEmpty", { zoom: LANE_MIN_ZOOM })}
          </p>
        ) : (
          <ul className="mt-1 flex flex-col">
            {junctions.map((j) => (
              <li key={junctionKey(j.nodes)}>
                <button
                  type="button"
                  onClick={() => showJunction(j)}
                  aria-current={picked.some((p) => p.key === junctionKey(j.nodes)) ? "true" : undefined}
                  className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-start hover:bg-slate-100 aria-[current=true]:bg-amber-50"
                >
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {savedName(j) || t("setup.junction.unnamed")}
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">
                    {[
                      storedControl(j) && t(`setup.junction.control.${storedControl(j)!}`),
                      j.priority_crossings === true && t("setup.junction.crossings.priority"),
                      j.priority_crossings === false && t("setup.junction.crossings.none"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <CorridorList
        corridors={corridors}
        open={openCorridor}
        onOpen={(id) => {
          setPicked([]);
          setSelected(null);
          setOpenCorridor(id);
          const c = corridors.find((x) => x.id === id);
          if (map && c?.junctions.length) {
            const lons = c.junctions.map((j) => j.lonlat[0]);
            const lats = c.junctions.map((j) => j.lonlat[1]);
            map.fitBounds(
              [
                [Math.min(...lons), Math.min(...lats)],
                [Math.max(...lons), Math.max(...lats)],
              ],
              { padding: 60, maxZoom: LANE_MIN_ZOOM + 1 },
            );
          }
        }}
      />
    </div>
  );

  if (!active) return null;
  return panel ? createPortal(body, panel) : body;
}

/** One selected junction, as the panel shows it. */
interface JunctionRow {
  key: string;
  name: string;
  /** The control OSM maps here. */
  osmControl: JunctionControl;
  /** Whether OSM maps a zebra crossing here. */
  osmZebra: boolean;
  /** Its control now: the planner's, else OSM's. */
  control: JunctionControl;
  /** Whether people on foot go first at its crossings now. */
  crossings: boolean;
  /** A two-way stop's main road now (OSM ways). */
  main: number[];
  /** Its streets by name, with their OSM ways (for the main road). */
  streets: { label: string; ways: number[] }[];
  /** Whether its shape is drawn (so what OSM maps is known). */
  known: boolean;
  setup: JunctionSetup | undefined;
}

/** Most people an hour the panel takes for a junction's crossings (the API's limit). */
const MAX_CROSSING_PEOPLE = 5000;

/** Purpose: people an hour typed in the junction panel; empty or not a number gives `null` (the typical number). */
function parseCrossingPeople(text: string): number | null {
  const n = Math.round(Number(text));
  return text.trim() === "" || !Number.isFinite(n) ? null : Math.min(MAX_CROSSING_PEOPLE, Math.max(0, n));
}

/** The controls in the order the panel offers them. */
const CONTROLS: readonly JunctionControl[] = ["signals", "two_way_stop", "all_way_stop", "none"];

/** The swatch of a junction's control in the list of several. */
const CONTROL_SWATCH: Record<JunctionControl, string> = {
  signals: SIGNAL_JUNCTION_COLOR,
  two_way_stop: "#dc2626",
  all_way_stop: "#7f1d1d",
  none: "#a8adb6",
};

/**
 * Purpose: the panel of the selected junctions: their control (as OSM maps it, traffic lights, two-way stop,
 * all-way stop or none), a two-way stop's main road, and whether people on foot go first at the crossings. One
 * choice applies to every selected junction; while they differ, no choice is marked.
 */
function JunctionForm({
  picked,
  editable,
  onSet,
  onUnselect,
  onClose,
  corridor,
}: {
  picked: JunctionRow[];
  editable: boolean;
  onSet: (patch: JunctionPatch) => void;
  onUnselect: (key: string) => void;
  onClose: () => void;
  /** Two or more junctions picked: whether all have lights, and making a signal corridor of them. */
  corridor?: { ok: boolean; make: () => void } | null;
}) {
  const { t } = useI18n();
  const one = picked.length === 1 ? picked[0]! : null;
  const same = <T,>(f: (j: JunctionRow) => T): T | null => {
    const v = new Set(picked.map(f));
    return v.size === 1 ? [...v][0]! : null;
  };
  const control = same((j) =>
    j.setup?.control || typeof j.setup?.signals === "boolean" ? j.control : "osm",
  );
  const crossings = same((j) =>
    typeof j.setup?.priority_crossings === "boolean" ? j.setup.priority_crossings : "osm",
  );
  const lights = picked.every((j) => j.control === "signals");
  const walkers = picked.every((j) => j.crossings && j.control !== "signals");
  const people = same((j) => j.setup?.pedestrians_per_hour);
  const typicalPeople = central("road.crossing_pedestrians_per_hour", "*", undefined);
  const counts = CONTROLS.map((c) => [c, picked.filter((j) => j.control === c).length] as const).filter(
    ([, n]) => n > 0,
  );
  const osmText = (j: JunctionRow) =>
    [t(`setup.junction.osm.${j.osmControl}`), j.osmZebra ? t("setup.junction.osmZebra") : ""]
      .filter(Boolean)
      .join(" · ");
  return (
    <section
      aria-label={one ? t("setup.junction.title") : t("setup.junction.selected", { count: picked.length })}
      className="flex flex-col gap-3.5"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold">
            {one
              ? one.name || t("setup.junction.unnamed")
              : t("setup.junction.selected", { count: picked.length })}
          </h3>
          {one ? (
            one.known && <p className="text-xs text-slate-500">{osmText(one)}</p>
          ) : (
            <p className="text-xs text-slate-500">
              {counts.map(([c, n]) => `${t(`setup.junction.control.${c}`)}: ${n}`).join(" · ")}
            </p>
          )}
        </div>
        {one?.setup && <span className="tag shrink-0 bg-slate-900 text-white">{t("setup.setUp")}</span>}
        <button
          type="button"
          className="icon-btn -mt-2 -me-2"
          aria-label={one ? t("setup.close") : t("setup.junction.clear")}
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      {!one && (
        <ul className="flex flex-col">
          {picked.map((j) => (
            <li key={j.key} className="flex min-h-11 items-center gap-2.5 ps-2">
              <span
                aria-hidden="true"
                className="h-3 w-3 shrink-0 rounded-[3px]"
                style={{ background: CONTROL_SWATCH[j.control] }}
              />
              <span className="min-w-0 flex-1 truncate font-medium">
                {j.name || t("setup.junction.unnamed")}
              </span>
              <button
                type="button"
                className="icon-btn text-slate-500"
                aria-label={t("setup.junction.unselect", { name: j.name || t("setup.junction.unnamed") })}
                onClick={() => onUnselect(j.key)}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="caps">{t("setup.junction.controlLabel")}</span>
        <div
          role="group"
          aria-label={t("setup.junction.controlLabel")}
          className="seg grid grid-cols-2 [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:py-1 [&>button]:leading-tight [&>button]:whitespace-normal"
        >
          <button
            type="button"
            className="col-span-2"
            aria-pressed={control === "osm"}
            disabled={!editable}
            onClick={() => onSet({ control: null, main: null })}
          >
            {t("setup.junction.asOsm")}
          </button>
          {CONTROLS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={control === c}
              disabled={!editable}
              onClick={() => onSet({ control: c })}
            >
              {t(`setup.junction.control.${c}`)}
            </button>
          ))}
        </div>
      </div>
      {one && one.control === "two_way_stop" && one.streets.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <span className="caps">{t("setup.junction.mainRoad")}</span>
          <div role="group" aria-label={t("setup.junction.mainRoad")} className="flex flex-wrap gap-1.5">
            {one.streets.map((st) => {
              const on = st.ways.some((w) => one.main.includes(w));
              return (
                <button
                  key={st.label}
                  type="button"
                  className="chip"
                  aria-pressed={on}
                  disabled={!editable}
                  onClick={() => {
                    const next = on
                      ? one.main.filter((w) => !st.ways.includes(w))
                      : [...new Set([...one.main, ...st.ways])];
                    onSet({ control: "two_way_stop", main: next.sort((a, b) => a - b) });
                  }}
                >
                  {st.label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-500">{t("setup.junction.mainNote")}</p>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="caps">{t("setup.junction.crossings")}</span>
        <div
          role="group"
          aria-label={t("setup.junction.crossings")}
          className="seg [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:py-1 [&>button]:leading-tight [&>button]:whitespace-normal"
        >
          <button
            type="button"
            aria-pressed={!lights && crossings === "osm"}
            disabled={!editable || lights}
            onClick={() => onSet({ priority_crossings: null })}
          >
            {t("setup.junction.asOsm")}
          </button>
          <button
            type="button"
            aria-pressed={!lights && crossings === true}
            disabled={!editable || lights}
            onClick={() => onSet({ priority_crossings: true })}
          >
            {t("setup.junction.crossings.priority")}
          </button>
          <button
            type="button"
            aria-pressed={!lights && crossings === false}
            disabled={!editable || lights}
            onClick={() => onSet({ priority_crossings: false })}
          >
            {t("setup.junction.crossings.none")}
          </button>
        </div>
        {lights && <p className="text-xs text-slate-500">{t("setup.junction.crossings.lights")}</p>}
      </div>
      {walkers && (
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="caps">{t("setup.junction.people")}</span>
          <span className="flex items-center gap-1.5">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_CROSSING_PEOPLE}
              step={10}
              disabled={!editable}
              className="input min-h-11 w-full min-w-0 tabular-nums"
              placeholder={people === null ? t("rail.multi.mixedShort") : String(typicalPeople)}
              value={people ?? ""}
              onChange={(ev) => onSet({ pedestrians_per_hour: parseCrossingPeople(ev.target.value) })}
            />
            <span className="shrink-0 text-xs text-slate-500">{t("setup.junction.peoplePerHour")}</span>
          </span>
          <span className="text-xs text-slate-500">
            {t("setup.junction.peopleNote", { count: typicalPeople })}
          </span>
        </label>
      )}
      {lights && (
        <JunctionPriorityForm
          value={same((j) => JSON.stringify(j.setup?.signal_priority ?? null))}
          editable={editable}
          onSet={(p) => onSet({ signal_priority: p })}
        />
      )}
      {!one && (control === null || crossings === null) && (
        <p className="text-sm text-slate-700">{t("setup.junction.differ", { count: picked.length })}</p>
      )}
      <p className="text-sm text-slate-700">{t("setup.junction.note")}</p>
      {corridor && (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            className="btn min-h-11 self-start"
            disabled={!corridor.ok}
            onClick={corridor.make}
          >
            {t("corridor.make")}
          </button>
          <p className="text-xs text-slate-500">
            {corridor.ok ? t("corridor.makeNote") : t("corridor.makeLights")}
          </p>
        </div>
      )}
      {editable && <p className="text-xs text-slate-500">{t("setup.junction.more")}</p>}
    </section>
  );
}

const PRIORITY_ACTIONS = ["extend", "early", "insert"] as const;

/**
 * Purpose: the signal priority of the selected junctions' lights for street lines in the road run: as each line
 * sets it, off, or their own actions and detection distance. `value` is the setups' priority as JSON (null
 * while they differ).
 */
function JunctionPriorityForm({
  value,
  editable,
  onSet,
}: {
  value: string | null;
  editable: boolean;
  onSet: (p: JunctionPriority | null) => void;
}) {
  const { t } = useI18n();
  const p = value === null ? undefined : (JSON.parse(value) as JunctionPriority | null);
  const mode = p === undefined ? null : (p?.mode ?? "lines");
  const typical = central("road.tsp_detect_m", "*", undefined);
  const own = p?.mode === "own" ? p : null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="caps">{t("setup.junction.priority")}</span>
      <div
        role="group"
        aria-label={t("setup.junction.priority")}
        className="seg [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:py-1 [&>button]:leading-tight [&>button]:whitespace-normal"
      >
        <button
          type="button"
          aria-pressed={mode === "lines"}
          disabled={!editable}
          onClick={() => onSet(null)}
        >
          {t("setup.junction.priority.lines")}
        </button>
        <button
          type="button"
          aria-pressed={mode === "own"}
          disabled={!editable}
          onClick={() => onSet({ mode: "own", actions: [...PRIORITY_ACTIONS] })}
        >
          {t("setup.junction.priority.own")}
        </button>
        <button
          type="button"
          aria-pressed={mode === "off"}
          disabled={!editable}
          onClick={() => onSet({ mode: "off" })}
        >
          {t("setup.junction.priority.off")}
        </button>
      </div>
      {own && (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
            {PRIORITY_ACTIONS.map((a) => (
              <label key={a} className="flex min-h-11 items-center gap-1.5">
                <input
                  type="checkbox"
                  disabled={!editable}
                  checked={own.actions?.includes(a) ?? false}
                  onChange={(ev) => {
                    const actions = ev.target.checked
                      ? PRIORITY_ACTIONS.filter((x) => x === a || own.actions?.includes(x))
                      : (own.actions ?? []).filter((x) => x !== a);
                    onSet({ ...own, actions });
                  }}
                />
                {t(`street.priority.action.${a}`)}
              </label>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-sm">
            <span className="min-w-0 flex-1">{t("setup.junction.priority.detect")}</span>
            <input
              type="number"
              inputMode="numeric"
              min={10}
              max={500}
              step={10}
              disabled={!editable}
              className="input min-h-11 w-24 tabular-nums"
              placeholder={String(typical)}
              value={own.detect_m ?? ""}
              onChange={(ev) => {
                const n = Number(ev.target.value);
                const rest: JunctionPriority = {
                  mode: "own",
                  ...(own.actions ? { actions: own.actions } : {}),
                };
                onSet(
                  ev.target.value === "" || !Number.isFinite(n)
                    ? rest
                    : { ...rest, detect_m: Math.min(500, Math.max(10, n)) },
                );
              }}
            />
            <span className="shrink-0 text-xs text-slate-500">m</span>
          </label>
        </>
      )}
      <p className="text-xs text-slate-500">{t("setup.junction.priority.note")}</p>
    </div>
  );
}

/** One selected street, as the panel for several shows it. */
interface StreetRow {
  way: number;
  name: string;
  setup: StreetSetup | undefined;
  /** Whether its shape has loaded (a change only goes to loaded streets). */
  loaded: boolean;
}

/**
 * Purpose: the panel of several selected streets (Shift-click adds one): what they share. Their layout as OSM
 * maps it, or one street's custom layout given to all; and the traffic at peak. A field shows its value only
 * when all the streets have the same one; a change applies to all of them.
 */
function MultiStreetForm({
  rows,
  editable,
  onPatch,
  onCopyLayout,
  onReset,
  onUnselect,
  onClose,
}: {
  rows: StreetRow[];
  editable: boolean;
  onPatch: (patch: Partial<StreetSetup>) => void;
  onCopyLayout: (from: number) => void;
  onReset: () => void;
  onUnselect: (way: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const nameOf = (r: StreetRow) => r.name || t("setup.streetNum", { way: r.way });
  const custom = (r: StreetRow) => !!r.setup?.sections;
  const allOsm = rows.every((r) => !custom(r));
  const sameOf = (f: "cars_morning_peak" | "cars_evening_peak") => {
    const v = rows.map((r) => r.setup?.[f] ?? null);
    return v.every((x) => x === v[0]) ? v[0] : undefined;
  };
  const withLayout = rows.filter(custom);
  return (
    <section aria-label={t("setup.multi.title", { count: rows.length })} className="flex flex-col gap-3.5">
      <div className="flex items-start gap-2">
        <h3 className="min-w-0 flex-1 truncate text-base font-semibold">
          {t("setup.multi.title", { count: rows.length })}
        </h3>
        <button
          type="button"
          className="icon-btn -mt-2 -me-2"
          aria-label={t("setup.multi.clear")}
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <ul className="flex flex-col">
        {rows.map((r) => (
          <li key={r.way} className="flex min-h-11 items-center gap-2.5 ps-2">
            <span className="min-w-0 flex-1 truncate font-medium">{nameOf(r)}</span>
            <span className="shrink-0 text-xs text-slate-500">
              {custom(r) ? t("setup.lay.custom") : t("setup.lay.osm")}
            </span>
            <button
              type="button"
              className="icon-btn text-slate-500"
              aria-label={t("setup.multi.unselect", { name: nameOf(r) })}
              onClick={() => onUnselect(r.way)}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      {rows.some((r) => !r.loaded) && <p className="text-sm text-slate-600">{t("setup.moveToLoad")}</p>}

      <fieldset disabled={!editable} className="flex flex-col gap-2">
        <legend className="font-medium">{t("setup.lay.mode")}</legend>
        <button
          type="button"
          className="btn w-full"
          aria-pressed={allOsm}
          onClick={() => !allOsm && onPatch(OSM_LANES)}
        >
          {t("setup.multi.allOsm")}
        </button>
        {withLayout.map((r) => (
          <button key={r.way} type="button" className="btn w-full" onClick={() => onCopyLayout(r.way)}>
            {t("setup.multi.copyLayout", { name: nameOf(r) })}
          </button>
        ))}
        {withLayout.length === 0 && <p className="text-xs text-slate-500">{t("setup.multi.layoutHint")}</p>}
      </fieldset>

      <fieldset disabled={!editable} className="flex flex-col gap-1.5">
        <legend className="font-medium">{t("setup.traffic")}</legend>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              [
                "cars_morning_peak",
                "setup.morningPeak",
                projectServiceDay().peaks[0] ?? DEFAULT_SERVICE_DAY.peaks[0],
              ],
              [
                "cars_evening_peak",
                "setup.eveningPeak",
                projectServiceDay().peaks[1] ?? DEFAULT_SERVICE_DAY.peaks[1],
              ],
            ] as const
          ).map(([field, label, win]) => {
            const v = sameOf(field);
            return (
              <label key={field} className="flex flex-col justify-between gap-1 text-sm">
                <span className="text-balance">
                  {t(label, { from: clock(win?.[0]), to: clock(win?.[1]) })}
                </span>
                <span className="flex items-center gap-1.5">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_PEAK_CARS}
                    step={10}
                    className="input min-h-11 w-full min-w-0 tabular-nums"
                    placeholder={v === undefined ? t("rail.multi.mixedShort") : t("setup.multi.typical")}
                    value={v ?? ""}
                    onChange={(ev) => onPatch({ [field]: parsePeakCars(ev.target.value) })}
                  />
                  <span className="shrink-0 text-xs text-slate-500">{t("setup.carsPerHour")}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {editable && rows.some((r) => r.setup) && (
        <button type="button" className="btn w-full" onClick={onReset}>
          {t("setup.multi.reset")}
        </button>
      )}
    </section>
  );
}

/** Purpose: a short list of what a setup sets, for the list of streets. */
function summary(s: StreetSetup, t: Translate, tn: TranslatePlural): string {
  const parts: string[] = [];
  if (s.sections) parts.push(t("setup.sum.custom"));
  if (s.oneway != null) parts.push(t(s.oneway ? "setup.oneway" : "setup.twoway"));
  if (s.traffic_lanes != null) parts.push(tn("setup.sum.lanes", s.traffic_lanes));
  if (s.bus_lane != null) parts.push(t(s.bus_lane ? "setup.sum.busLane" : "setup.sum.noBusLane"));
  if (s.bike_lane != null) parts.push(t(s.bike_lane ? "setup.sum.bikeLane" : "setup.sum.noBikeLane"));
  if (s.separated != null) parts.push(t(s.separated ? "setup.sum.separated" : "setup.sum.painted"));
  if (s.tram != null) parts.push(t(s.tram === "own_lane" ? "setup.sum.tramOwn" : "setup.sum.tramMixed"));
  if (s.cars_morning_peak != null) parts.push(t("setup.sum.morning", { cars: s.cars_morning_peak }));
  if (s.cars_evening_peak != null) parts.push(t("setup.sum.evening", { cars: s.cars_evening_peak }));
  return parts.join(" · ");
}

function StreetForm({
  info,
  setup,
  lanes,
  editable,
  delays,
  onPatch,
  onReset,
  onClose,
}: {
  info: StreetInfo;
  setup: StreetSetup | undefined;
  /** The street's lanes from OpenStreetMap with the setup applied (ADR-0047), once built. */
  lanes?: readonly LaneProfile[];
  editable: boolean;
  delays: DelayShares;
  onPatch: (p: Partial<StreetSetup>) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const e = effective(info, setup);
  const osmLanes = osmTrafficLanes(info);
  const facts = [
    CLASS_LABEL[info.class] ? t(CLASS_LABEL[info.class]!) : info.class,
    info.oneway ? t("setup.oneway") : null,
    info.maxspeed_kmh ? t("setup.speed", { speed: Math.round(info.maxspeed_kmh) }) : null,
    info.width_m ? t("setup.width", { width: info.width_m }) : null,
    info.tram ? t("setup.tramRails") : null,
  ].filter(Boolean);
  const v = verdicts(info, e, delays);
  // A custom layout: the planner's sections, or (set up with the earlier lane controls) the lanes they drew.
  const legacy =
    !!setup &&
    [setup.oneway, setup.traffic_lanes, setup.bus_lane, setup.bike_lane, setup.separated, setup.tram].some(
      (x) => x != null,
    );
  const custom = !!setup?.sections || legacy;
  const start = () =>
    lanes && lanes.length ? sectionsFromLanes(lanes) : sectionsFromInfo(info, e.trafficLanes || osmLanes);
  const shown = setup?.sections ?? (custom ? start() : []);
  const customise = () => onPatch({ ...OSM_LANES, sections: start() });
  return (
    <section
      aria-label={t("setup.formLabel", { name: info.name || t("setup.unnamedLower") })}
      className="flex flex-col gap-3.5"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold">{info.name || t("setup.unnamed")}</h3>
          <p className="text-xs text-slate-500">{facts.join(" · ")}</p>
        </div>
        {setup && <span className="tag shrink-0 bg-slate-900 text-white">{t("setup.setUp")}</span>}
        <button
          type="button"
          className="icon-btn -mt-2 -me-2"
          aria-label={t("setup.close")}
          onClick={onClose}
        >
          ✕
        </button>
      </div>

      <div role="group" aria-label={t("setup.lay.mode")} className="seg [&>button]:min-h-11">
        <button
          type="button"
          aria-pressed={!custom}
          disabled={!editable}
          onClick={() => custom && onPatch(OSM_LANES)}
        >
          {t("setup.lay.osm")}
        </button>
        <button
          type="button"
          aria-pressed={custom}
          disabled={!editable}
          onClick={() => !custom && customise()}
        >
          {t("setup.lay.custom")}
        </button>
      </div>

      {custom ? (
        <SectionEditor
          key={info.way}
          sections={shown}
          streetWidth={info.width_m}
          editable={editable}
          onChange={(sections) => onPatch({ ...OSM_LANES, sections })}
        />
      ) : (
        <CrossSection e={e} oneway={e.oneway} lanes={lanes} />
      )}

      <fieldset disabled={!editable} className="flex flex-col gap-3.5">
        {e.trafficLanes > 0 && (
          <div role="group" aria-label={t("setup.traffic")}>
            <div className="font-medium">{t("setup.traffic")}</div>
            <div className="text-xs text-slate-500">
              {t("setup.trafficPeakHint", { cars: peakCarsDefault(info.class) })}
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {(
                [
                  [
                    "cars_morning_peak",
                    "setup.morningPeak",
                    projectServiceDay().peaks[0] ?? DEFAULT_SERVICE_DAY.peaks[0],
                  ],
                  [
                    "cars_evening_peak",
                    "setup.eveningPeak",
                    projectServiceDay().peaks[1] ?? DEFAULT_SERVICE_DAY.peaks[1],
                  ],
                ] as const
              ).map(([field, label, win]) => (
                <label key={field} className="flex flex-col justify-between gap-1 text-sm">
                  <span className="text-balance">
                    {t(label, { from: clock(win?.[0]), to: clock(win?.[1]) })}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_PEAK_CARS}
                      step={10}
                      className="input min-h-11 w-full min-w-0 tabular-nums"
                      placeholder={String(peakCarsDefault(info.class))}
                      value={setup?.[field] ?? ""}
                      onChange={(ev) => onPatch({ [field]: parsePeakCars(ev.target.value) })}
                    />
                    <span className="shrink-0 text-xs text-slate-500">{t("setup.carsPerHour")}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
      </fieldset>

      <section aria-label={t("setup.reliability")}>
        <h4 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
          {t("setup.reliability")}
        </h4>
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {v.map((x, i) => (
            <li key={i} className="flex items-start gap-2 text-sm">
              <span
                className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${LEVEL_STYLE[x.level].cls}`}
                aria-label={t(`severity.${x.level}`)}
              >
                {LEVEL_STYLE[x.level].mark}
              </span>
              <span>
                <b className="font-semibold">{t("setup.who", { who: t(WHO[x.who]) })}</b> {x.text}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {editable && setup && (
        <button type="button" className="btn w-full" onClick={onReset}>
          {t("setup.reset")}
        </button>
      )}
    </section>
  );
}

/** Purpose: seconds after midnight as "7:00"; empty when unknown. */
function clock(sec: number | undefined): string {
  if (sec == null) return "";
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

function Legend() {
  const { t } = useI18n();
  const items: [keyof typeof PRIORITY_COLOR, MessageKey][] = [
    ["separated", "setup.legend.separated"],
    ["painted", "setup.legend.painted"],
    ["mixed", "setup.legend.mixed"],
    ["other", "setup.legend.other"],
  ];
  const lanes: [LaneKind, MessageKey][] = [
    ["traffic", "setup.x.car"],
    ["bus", "setup.x.bus"],
    ["bike", "setup.x.bike"],
    ["tram", "setup.x.tram"],
    ["tram_space", "setup.x.tramSpace"],
    ["pavement", "setup.x.walk"],
    ["green", "setup.x.green"],
  ];
  return (
    <ul aria-label={t("setup.legend")} className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600">
      {items.map(([k, l]) => (
        <li key={k} className="flex items-center gap-1.5">
          <span className="inline-block h-1.5 w-5 rounded-full" style={{ background: PRIORITY_COLOR[k] }} />
          {t(l)}
        </li>
      ))}
      <li className="col-span-2 flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-5 rounded-full border-2 border-slate-900 bg-white" />{" "}
        {t("setup.legend.yours")}
      </li>
      <li className="col-span-2 mt-1 font-medium text-slate-700">
        {t("setup.legend.lanes", { zoom: LANE_MIN_ZOOM })}
      </li>
      <li className="col-span-2 flex items-center gap-1.5">
        <span
          className="inline-block h-2.5 w-5 rounded-sm border border-slate-400"
          style={{ background: SIGNAL_JUNCTION_COLOR }}
        />
        {t("setup.legend.signals")}
      </li>
      <li className="col-span-2 flex items-center gap-1.5">
        <svg aria-hidden="true" viewBox="0 0 20 10" className="h-2.5 w-5">
          <polygon
            points="8,1 12,1 14,3 14,7 12,9 8,9 6,7 6,3"
            fill="#dc2626"
            stroke="#fff"
            strokeWidth="0.8"
          />
        </svg>
        {t("setup.legend.stop")}
      </li>
      <li className="col-span-2 flex items-center gap-1.5">
        <svg aria-hidden="true" viewBox="0 0 20 10" className="h-2.5 w-5">
          <polygon points="10,0.5 14.5,5 10,9.5 5.5,5" fill="#fff" stroke="#334155" strokeWidth="0.6" />
          <polygon points="10,2.5 12.5,5 10,7.5 7.5,5" fill="#facc15" />
        </svg>
        {t("setup.legend.mainRoad")}
      </li>
      <li className="col-span-2 flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="inline-block h-2.5 w-5 rounded-sm border border-slate-400"
          style={{ background: "repeating-linear-gradient(90deg, #fff 0 2px, #9ca3af 2px 4px)" }}
        />
        {t("setup.legend.zebra")}
      </li>
      {lanes.map(([k, l]) => (
        <li key={k} className="flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-5 rounded-sm border border-slate-400"
            style={{ background: LANE_COLOR[k] }}
          />
          <span className="first-letter:uppercase">{t(l)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Purpose: the point halfway along a street's drawn shape, where its comments are kept. */
function middleOf(info: StreetInfo): [number, number] {
  const c = info.coords[Math.floor(info.coords.length / 2)] ?? info.coords[0]!;
  return [c[0], c[1]];
}
