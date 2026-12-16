import { type Map as MapLibreMap, Marker } from "maplibre-gl";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/i18n";
import { CameraIcon, CloseIcon, LayersIcon, SearchIcon } from "../shell/icons";
import { availableOverlays, type Basemap } from "./basemaps";
import type { LayerStack, MARKS } from "./layerStack";
import { BaseList, LayerList, type LegendEntry } from "./LayerPanel";
import type { ProjectLayerRows } from "./layerStackContext";
import { type Place, searchPlaces } from "./places";
import { StreetPhotoPanel } from "./StreetPhotoPanel";
import { onStreetPhotoSources, refreshStreetPhotoSources, streetPhotoSources } from "./streetPhotos";
import { engineErrorText } from "../i18n/engine";
import { useScenariosState } from "../features/scenarios/useScenarios";

type Open = "search" | "layers" | "photos" | null;

/** What the layer list shows and changes (MapView works it out from the map and the person's list). */
export interface LayerProps {
  /** Row ids shown, top first. */
  rows: readonly string[];
  marks: readonly (typeof MARKS)[number][];
  /** The basemap group's rows, top first. */
  base: readonly string[];
  /** The imagery basemaps offered (rows of the basemap group). */
  imagery: readonly Basemap[];
  stack: LayerStack;
  onStack: (next: LayerStack) => void;
  /** The WMS and WMTS overlays shown, by id. */
  overlays: ReadonlySet<string>;
  onOverlays: (ids: ReadonlySet<string>) => void;
  legends?: Record<string, readonly LegendEntry[]>;
  /** Other projects shown as read-only layers, in a project. */
  projects?: ProjectLayerRows;
}

const NO_LAYERS: LayerProps = {
  rows: [],
  marks: [],
  base: ["base:labels", "base:map"],
  imagery: [],
  stack: {},
  onStack: () => {},
  overlays: new Set(),
  onOverlays: () => {},
};

/**
 * Purpose: the map's own buttons above the zoom buttons: place search, and the layer control (the layer list
 * and the basemap). Each opens a panel to the left of the buttons.
 */
export function MapControls({
  map,
  basemap,
  onBasemap,
  layers = NO_LAYERS,
}: {
  map: MapLibreMap | null;
  basemap: Basemap;
  onBasemap: (b: Basemap) => void;
  layers?: LayerProps;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Open>(null);
  const root = useRef<HTMLDivElement>(null);
  // Street photos (plugins such as Panoramax): offered once the API says it serves the source.
  const [, setSources] = useState(0);
  useEffect(() => {
    const stop = onStreetPhotoSources(() => setSources((n) => n + 1));
    void refreshStreetPhotoSources();
    return stop;
  }, []);
  const photos = streetPhotoSources().length > 0;

  // Close on Escape and on a press anywhere else, the map included (Homlo: it should close as easily as a menu);
  // the press still pans the map, as nothing stops it. Street photos, picked on the map, close on Escape or elsewhere.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
    };
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (root.current?.contains(el)) return;
      // Street photos are picked by a click on the map, so that panel stays open over it.
      if (open === "photos" && el?.closest?.(".maplibregl-map")) return;
      setOpen(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open]);

  const toggle = (o: Exclude<Open, null>) => setOpen((x) => (x === o ? null : o));
  const button = (o: Exclude<Open, null>, label: string, icon: React.ReactNode, tour: string) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={open === o}
      data-tour={tour}
      onClick={() => toggle(o)}
      className={`flex! items-center justify-center ${open === o ? "bg-blue-50! text-blue-700" : "text-slate-700"}`}
    >
      {icon}
    </button>
  );

  return (
    <div ref={root} className="relative">
      <div className="maplibregl-ctrl-group">
        {button("search", t("map.search"), <SearchIcon size={17} />, "map-search")}
        {button("layers", t("map.layers"), <LayersIcon size={17} />, "map-layers")}
        {photos && button("photos", t("photos.button"), <CameraIcon size={17} />, "map-photos")}
      </div>
      {open && (
        <div className="absolute top-0 right-full mr-2 max-h-[38vh] w-[22rem] overflow-y-auto md:max-h-[70vh] max-w-[calc(100vw-4.5rem)] rounded-xl border border-slate-200 bg-white text-sm text-slate-900 shadow-xl">
          {open === "search" ? (
            <PlaceSearch map={map} onClose={() => setOpen(null)} />
          ) : open === "photos" ? (
            <StreetPhotoPanel map={map} onClose={() => setOpen(null)} />
          ) : (
            <LayerPanel
              basemap={basemap}
              onBasemap={onBasemap}
              layers={layers}
              onClose={() => setOpen(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}

function PanelHead({ title, onClose }: { title: string; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between gap-2 px-3 pt-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <button type="button" className="icon-btn h-9! w-9!" aria-label={t("common.close")} onClick={onClose}>
        <CloseIcon size={18} />
      </button>
    </div>
  );
}

/** Wait after typing stops before searching, ms; Enter searches at once. */
const TYPE_DELAY_MS = 450;

/**
 * Purpose: find a town, street, station or address and move the map there, with a pin on it.
 * Side effects: asks the API's place search; moves the map; adds a marker until the next search or close.
 */
function PlaceSearch({ map, onClose }: { map: MapLibreMap | null; onClose: () => void }) {
  const { t, language } = useI18n();
  const [q, setQ] = useState("");
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "searching" }
    | { kind: "found"; q: string; places: Place[] }
    | { kind: "error"; text: string }
  >({ kind: "idle" });
  const request = useRef<AbortController | null>(null);

  const search = (text: string) => {
    request.current?.abort();
    if (text.trim().length < 2) {
      setState({ kind: "idle" });
      return;
    }
    const ctrl = new AbortController();
    request.current = ctrl;
    setState({ kind: "searching" });
    const c = map?.getCenter?.();
    // Towns and regions first, then streets: "Al Kiswah" near Damascus found only a street in Amman (B045).
    searchPlaces(text, {
      lang: language,
      near: c ? [c.lng, c.lat] : undefined,
      signal: ctrl.signal,
      areas: true,
    }).then(
      (places) => !ctrl.signal.aborted && setState({ kind: "found", q: text, places }),
      (err) => !ctrl.signal.aborted && setState({ kind: "error", text: engineErrorText(err) }),
    );
  };

  useEffect(() => {
    if (q.trim().length < 3) return;
    const timer = setTimeout(() => search(q), TYPE_DELAY_MS);
    return () => clearTimeout(timer);
    // `search` reads the map centre when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `search` reads the map centre and the language when it runs
  }, [q]);
  useEffect(() => () => request.current?.abort(), []);

  const go = (p: Place) => {
    if (!map) return;
    if (p.bbox)
      map.fitBounds(
        [
          [p.bbox[0], p.bbox[1]],
          [p.bbox[2], p.bbox[3]],
        ],
        { padding: 40, maxZoom: 16 },
      );
    else map.flyTo({ center: p.lonLat, zoom: Math.max(map.getZoom(), 16) });
    showPin(map, p.lonLat);
    onClose();
  };

  // Enter goes to the first place found for the text, or searches now.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (state.kind === "found" && state.q === q && state.places[0]) go(state.places[0]);
    else search(q);
  };

  return (
    <div role="search" aria-label={t("map.search")}>
      <PanelHead title={t("map.search")} onClose={onClose} />
      <form className="px-3 pt-1 pb-2" onSubmit={submit}>
        <label className="field">
          <SearchIcon size={18} />
          <input
            // The panel opens on purpose to type into it.
            autoFocus
            type="search"
            value={q}
            aria-label={t("map.searchPlaceholder")}
            placeholder={t("map.searchPlaceholder")}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
      </form>
      <div className="max-h-72 overflow-y-auto px-1.5 pb-1.5" aria-live="polite">
        {state.kind === "searching" && <p className="px-2 py-2 text-slate-500">{t("map.searching")}</p>}
        {state.kind === "error" && (
          <p className="mx-1.5 mb-1.5 rounded bg-red-50 px-2 py-1.5 text-red-700">
            {t("map.searchFailed", { error: state.text })}
          </p>
        )}
        {state.kind === "found" && !state.places.length && (
          <p className="px-2 py-2 text-slate-500">{t("map.noPlaces")}</p>
        )}
        {state.kind === "found" && state.places.length > 0 && (
          <ul aria-label={t("map.places")}>
            {state.places.map((p, i) => (
              <li key={`${p.lonLat.join()}-${i}`}>
                <button
                  type="button"
                  className="menu-item min-h-0! flex-col items-start! gap-0! py-2"
                  onClick={() => go(p)}
                >
                  <span>{p.name}</span>
                  {p.context && <span className="text-xs font-normal text-slate-500">{p.context}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500">
        {t("map.searchCredit")}
      </p>
    </div>
  );
}

const pins = new WeakMap<MapLibreMap, Marker>();

/** Purpose: one pin on the map at the place last found. */
function showPin(map: MapLibreMap, at: [number, number]) {
  if (typeof Marker !== "function") return;
  pins.get(map)?.remove();
  const m = new Marker({ color: "#1d4ed8" }).setLngLat(at).addTo(map);
  pins.set(map, m);
}

/**
 * Purpose: the scenario the map, the tools and the tables show, chosen at the top of Map layers; archived
 * scenarios are left out. Nothing outside a project.
 */
function ScenarioPicker() {
  const { t } = useI18n();
  const state = useScenariosState();
  if (!state) return null;
  const open = state.list.filter((s) => !s.archived);
  return (
    <label className="flex items-center gap-2 px-3 pt-2">
      <span className="text-xs font-semibold text-slate-600">{t("scn2.mapLabel")}</span>
      <span className="field min-w-0 flex-1">
        <select value={state.shown} onChange={(e) => state.choose(e.target.value)}>
          {open.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}

/**
 * Purpose: the Map layers panel: the layer list (every layer the map can show, in drawing order, with switches,
 * opacity and blend) above the basemap picker.
 */
function LayerPanel({
  basemap,
  onBasemap,
  layers,
  onClose,
}: {
  basemap: Basemap;
  onBasemap: (b: Basemap) => void;
  layers: LayerProps;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div aria-label={t("map.layers")} role="group">
      <PanelHead title={t("map.layers")} onClose={onClose} />
      <ScenarioPicker />
      <LayerList
        rows={layers.rows}
        others={layers.base}
        marks={layers.marks}
        stack={layers.stack}
        onStack={layers.onStack}
        overlays={availableOverlays()}
        shownOverlays={layers.overlays}
        onOverlays={layers.onOverlays}
        legends={layers.legends}
        projects={layers.projects}
      />
      <BaseList
        rows={layers.base}
        others={layers.rows}
        imagery={layers.imagery}
        stack={layers.stack}
        onStack={layers.onStack}
        basemap={basemap}
        onBasemap={onBasemap}
      />
    </div>
  );
}
