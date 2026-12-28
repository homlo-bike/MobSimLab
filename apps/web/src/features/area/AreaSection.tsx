import { type ReactNode, useEffect, useRef, useState } from "react";
import { onLiveChange } from "../../collab/live";
import { formatInt, useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import {
  AREA_DISTANCES,
  AREA_RECHECK_MS,
  type AreaDistances,
  type AreaImport,
  type AreaMode,
  type AreaPolygon,
  type AreaView,
  LINE_M_RANGE,
  megabytes,
  type ProjectAreaApi,
  ringAreaKm2,
  STATION_M_RANGE,
} from "./api";
import { AreaOutline, DETAIL_COLOUR } from "./AreaOutline";
import { lazyNamed, LoadingScreen } from "../../shell/lazy";
import { notifyAreaChanged } from "./areaLayer";
import { countryName } from "../costs/economy";
import { engineErrorText } from "../../i18n/engine";
import { ConsoleLine } from "../../shell/messageConsole";

/** The map window loads with MapLibre only when it is opened (ProjectDialogs.tsx shows this section's list too). */
const AreaWindow = lazyNamed(() => import("./AreaWindow"), "AreaWindow");

const IMPORT_NAMES: Record<AreaImport["kind"], MessageKey> = {
  osm: "data.osm",
  dem: "data.dem",
  population: "pop.title",
};

/** Purpose: one line per import queued when the area was saved: started, already there, or why it could not start. */
export function AreaImports({ imports }: { imports: readonly AreaImport[] }) {
  const { t } = useI18n();
  if (!imports.length) return null;
  return (
    <ul className="m-0 mt-2 list-none p-0 text-sm" aria-live="polite">
      {imports.map((i) => {
        const what = t(IMPORT_NAMES[i.kind]);
        return (
          <li key={i.kind} className={i.status === "failed" ? "text-red-800" : "text-slate-700"}>
            <span aria-hidden="true">{i.status === "failed" ? "✕ " : "✓ "}</span>
            {i.status === "failed"
              ? t("area.import.failed", { what, reason: i.reason ?? "" })
              : t(i.status === "queued" ? "area.import.queued" : "area.import.current", { what })}
          </li>
        );
      })}
      <li className="mt-1 text-xs text-slate-500">{t("area.seeMapData")}</li>
    </ul>
  );
}

/** Purpose: the polygons as a list: colour, name, detail and area. */
export function PolygonList({ polygons }: { polygons: readonly AreaPolygon[] }) {
  const { t } = useI18n();
  return (
    <ul className="m-0 list-none p-0 text-sm">
      {polygons.map((p) => (
        <li key={p.id} className="flex items-center gap-2 py-0.5">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-sm"
            style={{ background: DETAIL_COLOUR[p.detail] }}
          />
          <span className="bidi-name min-w-0 flex-1 truncate">{p.name}</span>
          <span className="shrink-0 text-xs text-slate-500">
            {t("aw.polyLine", {
              detail: t(p.detail === "full" ? "aw.detail.full" : "aw.detail.main"),
              area: formatInt(ringAreaKm2(p.ring)),
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Purpose: one choice of a group of choices shown as cards (`role="radiogroup"` round them), with its help line. */
export function ChoiceCard({
  on,
  title,
  help,
  disabled,
  onPick,
}: {
  on: boolean;
  title: string;
  help: ReactNode;
  disabled?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      className={`flex min-h-11 w-full items-start gap-3 rounded-xl border-[1.5px] px-3.5 py-3 text-start disabled:opacity-50 ${on ? "border-blue-700 bg-blue-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}
      onClick={onPick}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 h-5 w-5 shrink-0 rounded-full ${on ? "border-[6px] border-blue-700" : "border-2 border-slate-400"}`}
      />
      <span>
        <b className="block">{title}</b>
        <span className="text-[13px] text-slate-600">{help}</span>
      </span>
    </button>
  );
}

const inRange = (v: number, [lo, hi]: readonly [number, number]) => Number.isInteger(v) && v >= lo && v <= hi;

/**
 * Purpose: the automatic area's distances with Apply: round stations, stops and depots, and along lines.
 * Inputs: the distances in use, whether they may be changed, and what Apply does.
 */
function DistancesForm({
  value,
  disabled,
  onApply,
}: {
  value: AreaDistances;
  disabled: boolean;
  onApply: (d: AreaDistances) => void;
}) {
  const { t } = useI18n();
  const [station, setStation] = useState(String(value.stationM));
  const [line, setLine] = useState(String(value.lineM));
  useEffect(() => {
    setStation(String(value.stationM));
    setLine(String(value.lineM));
  }, [value.stationM, value.lineM]);
  const d = { stationM: Number(station), lineM: Number(line) };
  const valid = inRange(d.stationM, STATION_M_RANGE) && inRange(d.lineM, LINE_M_RANGE);
  const same = d.stationM === value.stationM && d.lineM === value.lineM;
  const field = (
    id: string,
    text: string,
    v: string,
    set: (v: string) => void,
    [lo, hi]: readonly [number, number],
  ) => (
    <div>
      <label className="mb-1 block text-sm font-semibold" htmlFor={id}>
        {text}
      </label>
      <div className="field w-36">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={lo}
          max={hi}
          step={50}
          value={v}
          disabled={disabled}
          aria-invalid={!inRange(Number(v), [lo, hi])}
          aria-describedby={`${id}-range pa-dist-help`}
          onChange={(e) => set(e.target.value)}
        />
      </div>
      <div id={`${id}-range`} className="mt-1 text-xs text-slate-600">
        {formatInt(lo)}–{formatInt(hi)} m
      </div>
    </div>
  );
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-end gap-3">
        {field("pa-station", t("aw.dist.station"), station, setStation, STATION_M_RANGE)}
        {field("pa-line", t("aw.dist.line"), line, setLine, LINE_M_RANGE)}
        <button
          type="button"
          className="btn"
          disabled={disabled || !valid || same}
          onClick={() => onApply(d)}
        >
          {t("aw.dist.apply")}
        </button>
      </div>
      <p id="pa-dist-help" className="mt-1.5 text-xs text-slate-600">
        {t("aw.dist.help")}
      </p>
    </div>
  );
}

/**
 * Preferences, Project area: the polygons drawn round the project, when its map data was downloaded, and the
 * area window to change them (Edit area). Owners and Editors change the area and download the map data again.
 */
export function AreaSection({
  api,
  editable,
  projectName,
}: {
  api: ProjectAreaApi;
  editable: boolean;
  projectName?: string;
}) {
  const { t, tn, language } = useI18n();
  const [view, setView] = useState<AreaView | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "saved" | { error: string }>("idle");
  const [imports, setImports] = useState<AreaImport[]>([]);
  const [open, setOpen] = useState(false);
  const readNow = useRef<(() => void) | null>(null);
  // Only the latest read or change counts, so an older answer that comes last does not bring the old area back.
  const reads = useRef(0);
  const shown = useRef(false);
  useEffect(() => {
    let live = true;
    shown.current = false;
    const read = () => {
      const n = ++reads.current;
      api
        .get()
        .then((a) => {
          if (!live || n !== reads.current) return;
          shown.current = true;
          setView(a);
        })
        // A failed read again (a network blip) leaves the area shown, which is still right.
        .catch(
          (e: unknown) =>
            live && n === reads.current && !shown.current && setState({ error: engineErrorText(e) }),
        );
    };
    read();
    readNow.current = read;
    // An automatic area is worked out again after the drawing changed: the server says when, and pings sent while
    // the connection was down are made up for by reading again when it comes back.
    const stop = onLiveChange("area", read, { whenUp: true });
    return () => {
      live = false;
      readNow.current = null;
      stop();
    };
  }, [api]);
  const waiting = view?.mode === "auto" && !!view.updating;
  // A ping can also be lost on the server's side: while the area waits for its update, read it again now and then.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => readNow.current?.(), AREA_RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [waiting]);
  const save = async (polygons: AreaPolygon[], download: boolean) => {
    const r = await api.set(polygons, download);
    reads.current++;
    setView(r);
    notifyAreaChanged();
    setImports(r.imports);
    setState("saved");
    setOpen(false);
  };
  const choose = async (mode: AreaMode, distances?: AreaDistances) => {
    if (!api.setMode) return;
    setState("busy");
    try {
      const r = await api.setMode(mode, distances);
      reads.current++;
      setView(r);
      notifyAreaChanged();
      setState("idle");
    } catch (e) {
      setState({ error: engineErrorText(e) });
    }
  };
  const refresh = async () => {
    setState("busy");
    setImports([]);
    try {
      setImports((await api.refresh()).imports);
      setState("idle");
    } catch (e) {
      setState({ error: engineErrorText(e) });
    }
  };
  const polygons = view?.polygons ?? [];
  const mode: AreaMode = view?.mode ?? "drawn";
  const auto = mode === "auto";
  const countries = view?.countries?.countries ?? [];
  const date = view?.dataDate
    ? new Date(view.dataDate).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;
  return (
    <section
      aria-labelledby="pp-area"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 md:p-6"
    >
      <h2 id="pp-area" className="caps m-0">
        {t("area.title")}
      </h2>
      {!auto && <p className="mt-1 text-sm text-slate-600">{t("aw.prefsIntro")}</p>}
      {view && api.setMode && (
        <>
          <div className="mt-3 mb-1.5 text-sm font-semibold" id="pa-mode">
            {t("aw.mode")}
          </div>
          <div
            role="radiogroup"
            aria-labelledby="pa-mode"
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            <ChoiceCard
              on={auto}
              title={t("aw.mode.auto")}
              help={t("aw.mode.autoHelp")}
              disabled={!editable || state === "busy"}
              onPick={() => !auto && void choose("auto")}
            />
            <ChoiceCard
              on={!auto}
              title={t("aw.mode.drawn")}
              help={t("aw.mode.drawnHelp")}
              disabled={!editable || state === "busy"}
              // Never drawn: the area window opens to draw it, and the area follows the drawing until it is saved.
              onPick={() => auto && (view.drawn === false ? setOpen(true) : void choose("drawn"))}
            />
          </div>
          {auto && (
            <DistancesForm
              value={view.distances ?? AREA_DISTANCES}
              disabled={!editable || state === "busy"}
              onApply={(d) => void choose("auto", d)}
            />
          )}
          {auto && view.updating && (
            <p role="status" className="mt-2 text-sm text-slate-600">
              {t("aw.updating")}…
            </p>
          )}
        </>
      )}
      {!view && typeof state !== "object" ? (
        <p className="mt-3 text-sm text-slate-500">{t("common.loading")}</p>
      ) : polygons.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-slate-300 px-3.5 py-3 text-sm text-slate-600">
          {t(auto ? "aw.auto.none" : "aw.none")}
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-4 rounded-xl border border-slate-200 p-4 sm:flex-row">
          <AreaOutline polygons={polygons} label={t("aw.outline")} />
          <div className="min-w-0 flex-1">
            <p className="m-0 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span>
                <b>{formatInt(view?.estimate.areaKm2 ?? 0)}</b> km²
              </span>
              <b>{tn("aw.count", polygons.length)}</b>
              <span>
                {date ? t("aw.dataFrom", { date }) : t("aw.noData")} ·{" "}
                {t("aw.download", { mb: formatInt(megabytes(view?.estimate.bytes ?? 0)) })}
              </span>
            </p>
            <div className="mt-2">
              <PolygonList polygons={polygons} />
            </div>
          </div>
        </div>
      )}
      {editable ? (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn-pri"
              disabled={!view || state === "busy"}
              onClick={() => setOpen(true)}
            >
              <span aria-hidden="true">▱ </span>
              {t(polygons.length && !auto ? "aw.editArea" : "aw.drawArea")}
            </button>
            {polygons.length > 0 && (
              <button
                type="button"
                className="btn"
                disabled={state === "busy"}
                onClick={() => void refresh()}
              >
                {t("aw.refresh")}
              </button>
            )}
            <ConsoleLine
              kind={typeof state === "object" ? "error" : "system"}
              source={t("tab.gis")}
              text={state === "saved" ? t("aw.saved") : typeof state === "object" ? state.error : null}
            />
          </div>
          {polygons.length > 0 && <p className="mt-2 text-xs text-slate-500">{t("aw.refreshHelp")}</p>}
          {auto && <p className="mt-1 text-xs text-slate-500">{t("aw.auto.drawHint")}</p>}
        </>
      ) : (
        <p className="mt-4 text-sm text-slate-500">{t("prefs.readOnly")}</p>
      )}
      {countries.length > 0 && (
        <p className="mt-3 text-sm text-slate-600">
          {countries.length === 1
            ? t("area.country", { name: countryName(countries[0]!, language) })
            : t("area.crossesBorder", {
                countries: countries
                  .map((c) => `${countryName(c, language)} ${Math.round(c.share * 100)} %`)
                  .join(", "),
                name: countryName(countries[0]!, language),
              })}
        </p>
      )}
      <AreaImports imports={imports} />
      {open && view && (
        <LoadingScreen>
          <AreaWindow
            initial={polygons}
            saved={polygons}
            projectName={projectName}
            // A project that opted in to downloading its map data keeps it in step with the area, also while its
            // first import still runs or after it failed; one reading it live stays so.
            initialDownload={!!(view?.downloads || view?.dataDate)}
            estimate={api.estimate}
            onSave={save}
            onClose={() => setOpen(false)}
          />
        </LoadingScreen>
      )}
    </section>
  );
}
