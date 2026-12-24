/**
 * What a street peak of a simulation found (the road simulator, SUMO, on the server): what to improve, the
 * run's summary, each line's measures, the events, and the download of its tables (FR-SIM-06).
 */
import { useMemo, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { clock } from "../journey-planner/format";
import { type PreferencesDoc } from "../../workspace/preferences";
import { roadFindings } from "./advice";
import { roadNoteText, roadProblemText } from "./notes";
import { FindingsList } from "../advice/Findings";
import type { LonLat } from "../street-lines/types";
import type {
  CarEmissions,
  Replay,
  RoadConflicts,
  RoadCrossingResult,
  RoadTramLineResult,
  RoadEmissions,
  RoadEvent,
  RoadLineResult,
  RoadResult,
} from "./types";
import { JunctionTable } from "./JunctionReport";
import { PriorityReport } from "./PriorityReport";
import { CorridorReport } from "./CorridorReport";
import { CountReport } from "./CountReport";
import { roadTables } from "./export";
import { parquetFile } from "./parquet";
import { zipFiles } from "../gis-export/formats";
import { download, fileName } from "../schematic/export";
import { engineErrorText } from "../../i18n/engine";
import { withUnit } from "../../i18n/units";
import { ConsoleLine } from "../../shell/messageConsole";

/** Both peaks in one run: the morning peak, then the evening peak as the run's second period. */
const pct = (x: number) => `${Math.round(x * 100)} %`;
const mins = (s: number) => (s < 90 ? withUnit(Math.round(s), "s") : withUnit((s / 60).toFixed(1), "min"));
/**
 * Purpose: download a finished run's results as a zip of Parquet tables (`roadTables`). A run whose replay
 * cannot be loaded still gives its lines, events and hotspots.
 * Side effects: loads the replay and starts a download.
 */
export function ParquetDownload({
  result,
  loadReplay,
  name,
  save = download,
}: {
  result: RoadResult;
  loadReplay: () => Promise<Replay>;
  name: string;
  save?: (blob: Blob, name: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const replay = await loadReplay().catch(() => null);
      const files: Record<string, Uint8Array> = {};
      for (const table of roadTables(result, replay))
        files[`${table.name}.parquet`] = parquetFile(table.columns);
      save(
        new Blob([zipFiles(files) as BlobPart], { type: "application/zip" }),
        fileName(`${name}-parquet`, "zip"),
      );
    } catch (err) {
      setError(t("road.parquet.failed", { error: engineErrorText(err) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void run()}
        className="min-h-11 rounded border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
      >
        {t("road.parquet")}
      </button>
      <p className="mt-1 text-xs text-slate-600">{t("road.parquet.note")}</p>
      <ConsoleLine kind="error" source={t("sim.road")} text={error} />
    </div>
  );
}

/** Purpose: what to improve, the run's summary, each line's measures and the events. */
export function Results({
  result: whole,
  prefs,
  map,
}: {
  result: RoadResult;
  prefs: PreferencesDoc["values"] | undefined;
  map: MapLibreMap | null;
}) {
  const { t } = useI18n();
  // A run of both peaks shows one peak at a time; the network is the same for both.
  const [peak, setPeak] = useState<1 | 2>(1);
  const result = useMemo<RoadResult>(
    () => (peak === 2 && whole.second ? { ...whole, ...whole.second, second: undefined } : whole),
    [whole, peak],
  );
  const r = result.run;
  const names = new Map(result.lines.map((l) => [l.index, l.name]));
  const findings = useMemo(() => (r ? roadFindings(result, prefs, t) : []), [r, result, prefs, t]);
  const show = map
    ? (at: LonLat) => map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 16.5) })
    : undefined;
  const peaks = whole.second?.run && whole.run ? [whole.run, whole.second.run] : null;
  return (
    <div className="space-y-3">
      {peaks && (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("road.peakShown")}>
          {peaks.map((p, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              className="chip"
              aria-checked={peak === i + 1}
              onClick={() => setPeak((i + 1) as 1 | 2)}
            >
              {clock(p.from_s)}–{clock(p.to_s)}
            </button>
          ))}
        </div>
      )}
      {r && <FindingsList findings={findings} onShow={show} />}
      {r && (
        <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
          <h3 className="caps mb-1">{t("road.summary")}</h3>
          <ul className="space-y-0.5">
            <li>{t("road.back", { n: r.back_in_depot, total: r.vehicles })}</li>
            <li>{t("road.teleports", { n: r.teleports })}</li>
            <li>{t("road.gridlocks", { n: r.gridlocks })}</li>
            <li>{t("road.collisions", { n: r.collisions })}</li>
            <li>{t("road.cars", { n: r.background_inserted })}</li>
            {result.network && (
              <li>
                {t("road.network", { km: result.network.km.toFixed(0), signals: result.network.signals })}
              </li>
            )}
            <li className="text-xs text-slate-500">{t("road.speedup", { x: Math.round(r.speedup) })}</li>
          </ul>
        </section>
      )}
      {result.notes.map((n, i) => (
        <p key={i} className="text-xs text-amber-800">
          {roadNoteText(t, n)}
        </p>
      ))}
      {result.lines.map((l) => (
        <LineCard key={l.index} line={l} />
      ))}
      {result.junctions && result.junctions.length > 0 && (
        <JunctionTable junctions={result.junctions} map={map} onShow={show} />
      )}
      {result.priority && <PriorityReport priority={result.priority} onShow={show} />}
      {result.corridors?.map((c, i) => (
        <CorridorReport key={i} corridor={c} lines={result.lines} onShow={show} />
      ))}
      {result.counts && <CountReport fit={result.counts} traffic={result.traffic} onShow={show} />}
      {result.level_crossings && result.level_crossings.length > 0 && (
        <LevelCrossingsTable crossings={result.level_crossings} names={names} onShow={show} />
      )}
      {result.tram_lines && result.tram_lines.length > 0 && <TramLinesTable lines={result.tram_lines} />}
      {result.conflicts && <ConflictsTable conflicts={result.conflicts} names={names} onShow={show} />}
      {result.emissions && result.emissions.total.car_km > 0 && (
        <CarEmissionsTable emissions={result.emissions} />
      )}
      {result.events.length > 0 && (
        <section className="text-sm">
          <h3 className="caps mb-1">{t("road.events")}</h3>
          <ul className="space-y-0.5 text-xs text-slate-700">
            {result.events.slice(0, 30).map((e: RoadEvent, k) => (
              <li key={k}>
                {t(`road.event.${e.kind}`, {
                  line: names.get(e.line) ?? "",
                  n: Number(e.vehicle.split("v").at(-1) ?? 0) + 1,
                  time: clock(e.t),
                })}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * Purpose: an amount in kilograms as text: grams below one kilogram, tonnes from a thousand (SI symbols, which
 * the app's unit texts do not translate).
 */
function mass(kg: number): string {
  if (kg >= 1000) return `${(kg / 1000).toFixed(kg >= 10_000 ? 0 : 1)} t`;
  if (kg >= 1) return `${kg.toFixed(kg >= 100 ? 0 : 1)} kg`;
  return `${(kg * 1000).toFixed(kg >= 0.1 ? 0 : 1)} g`;
}

/**
 * Purpose: what the background cars of a run drove, burnt and gave off: for the whole network, and for the
 * streets with the most CO2 (FR: car emissions and fuel use from the road simulation).
 */
export function CarEmissionsTable({ emissions }: { emissions: RoadEmissions }) {
  const { t } = useI18n();
  const cells = (e: CarEmissions) => [
    withUnit(e.car_km.toFixed(e.car_km >= 100 ? 0 : 1), "km"),
    mass(e.fuel_kg),
    mass(e.co2_kg),
    mass(e.nox_g / 1000),
    mass(e.pm_g / 1000),
  ];
  const heads = ["carKm", "fuel", "co2", "nox", "pm"] as const;
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.emissions")}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-start text-slate-500">
              <th scope="col" className="py-0.5 pe-2 text-start font-normal">
                {t("road.emissions.street")}
              </th>
              {heads.map((h) => (
                <th key={h} scope="col" className="py-0.5 ps-2 text-end font-normal">
                  {t(`road.emissions.${h}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="font-semibold">
              <th scope="row" className="py-0.5 pe-2 text-start">
                {t("road.emissions.network")}
              </th>
              {cells(emissions.total).map((c, i) => (
                <td key={i} className="py-0.5 ps-2 text-end tabular-nums">
                  {c}
                </td>
              ))}
            </tr>
            {emissions.streets.map((s) => (
              <tr key={s.name} className="border-t border-slate-100">
                <th scope="row" className="py-0.5 pe-2 text-start font-normal">
                  <bdi>{s.name}</bdi>
                </th>
                {cells(s).map((c, i) => (
                  <td key={i} className="py-0.5 ps-2 text-end tabular-nums">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {t("road.emissions.note", { model: emissions.model.replace(/^[^/]*\//, "").replaceAll("_", " ") })}
      </p>
    </section>
  );
}

/**
 * Purpose: the level crossings of a run: how often the trains closed each street, for how long, the longest
 * queue and the time the lines waited there, each with a button that shows the place on the map.
 */
export function LevelCrossingsTable({
  crossings,
  names,
  onShow,
}: {
  crossings: readonly RoadCrossingResult[];
  /** Line names by index. */
  names: ReadonlyMap<number, string>;
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.levelCrossings")}</h3>
      <ul className="space-y-0.5 text-xs">
        {crossings.map((c, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-2 border-t border-slate-100 py-0.5">
            <span className="min-w-0 flex-1">
              <bdi>{c.street || t("road.levelCrossings.unnamed")}</bdi>
              {" · "}
              {t("road.levelCrossings.row", {
                closures: c.closures,
                min: Math.round(c.closed_s / 60),
                queue: c.max_queue,
              })}
              {c.lines_lost_s > 0 && (
                <span className="text-slate-500">
                  {" · "}
                  {t("road.levelCrossings.lost", { min: mins(c.lines_lost_s) })} (
                  <bdi>{c.lines.map((x) => names.get(x) ?? `${x + 1}`).join(", ")}</bdi>)
                </span>
              )}
            </span>
            {onShow && (
              <button
                type="button"
                className="min-h-6 text-blue-700 underline"
                onClick={() => onShow(c.lonlat)}
              >
                {t("road.conflicts.show")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-slate-500">{t("road.levelCrossings.note")}</p>
    </section>
  );
}

/**
 * Purpose: the railway's tram lines on the run's streets: how many trams, how punctual they left their stops
 * there, the time they lost at lights and in traffic, and the conflicts they were in.
 */
export function TramLinesTable({ lines }: { lines: readonly RoadTramLineResult[] }) {
  const { t, tn } = useI18n();
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.tramLines")}</h3>
      <ul className="space-y-0.5 text-xs">
        {lines.map((l) => (
          <li key={l.line} className="border-t border-slate-100 py-0.5">
            <bdi className="font-medium">{l.line}</bdi>
            {" · "}
            {tn("road.tramLines.trams", l.trams)}
            {l.punctuality !== null && l.mean_delay_s !== null && (
              <>
                {" · "}
                {t("road.tramLines.onTime", { on: Math.round(l.punctuality * 100) })}
                {", "}
                {t("road.tramLines.late", { late: mins(l.mean_delay_s) })}
              </>
            )}
            <span className="text-slate-500">
              {" · "}
              {t("road.tramLines.signals", { signals: mins(l.lost_signals_s) })}
              {", "}
              {t("road.tramLines.traffic", { traffic: mins(l.lost_traffic_s) })}
              {l.conflicts !== undefined && (
                <>
                  {" · "}
                  {tn("road.tramLines.conflicts", l.conflicts)}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-slate-500">{t("road.tramLines.note")}</p>
    </section>
  );
}

/**
 * Purpose: the conflicts between vehicles in a run: how many, of which kind, and the junctions and streets
 * with the most, each with a button that shows the place on the map.
 */
export function ConflictsTable({
  conflicts,
  names,
  onShow,
}: {
  conflicts: RoadConflicts;
  /** Line names by index. */
  names: ReadonlyMap<number, string>;
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  const kinds = ["rear_end", "merging", "crossing", "other"] as const;
  const l = conflicts.limits;
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps mb-1">{t("road.conflicts")}</h3>
      <p>
        {t("road.conflicts.total", { n: conflicts.total, lines: conflicts.with_lines })}{" "}
        {kinds
          .filter((k) => conflicts.by_kind[k] > 0)
          .map((k) => t(`road.conflicts.kind.${k}`, { n: conflicts.by_kind[k] }))
          .join(" · ")}
      </p>
      {conflicts.places.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-xs">
          {conflicts.places.map((p, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2 border-t border-slate-100 py-0.5">
              <span className="min-w-0 flex-1">
                <bdi>{p.name || t(`road.conflicts.place.${p.kind}`)}</bdi>
                {p.name && p.kind === "junction" ? ` (${t("road.conflicts.place.junction")})` : ""}
                {p.lines.length > 0 && (
                  <span className="text-slate-500">
                    {" · "}
                    <bdi>{p.lines.map((x) => names.get(x) ?? `${x + 1}`).join(", ")}</bdi>
                  </span>
                )}
              </span>
              <span className="tabular-nums">{p.n}</span>
              {onShow && (
                <button
                  type="button"
                  className="min-h-6 text-blue-700 underline"
                  onClick={() => onShow(p.lonlat)}
                >
                  {t("road.conflicts.show")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs text-slate-500">
        {t("road.conflicts.note", { ttc: l.ttc_s, drac: l.drac_mps2, pet: l.pet_s })}
        {conflicts.scope === "lines" && <> {t("road.conflicts.scope")}</>}
      </p>
    </section>
  );
}

/** Purpose: one line's measures. */
export function LineCard({ line }: { line: RoadLineResult }) {
  const { t } = useI18n();
  const rows: [string, string][] = [];
  if (!line.problem) {
    // With no trip run to the end there is nothing to time: the measures stay blank (Damascus bug 30).
    const ran = (line.trips_run ?? 0) > 0;
    const ifRan = (v: string) => (ran ? v : "–");
    rows.push([t("road.kpi.trips"), `${line.trips_run ?? 0} / ${line.trips ?? 0}`]);
    rows.push([
      t("road.kpi.cycle"),
      `${mins(line.planned_run_s ?? 0)} → ${ifRan(mins(line.run_cycle_s ?? 0))}`,
    ]);
    rows.push([t("road.kpi.speed"), ifRan(withUnit((line.speed_kmh ?? 0).toFixed(1), "km/h"))]);
    rows.push([t("road.kpi.punctuality"), ifRan(pct(line.punctuality ?? 1))]);
    rows.push([
      t("road.kpi.delay"),
      ifRan(`${mins(line.mean_delay_s ?? 0)} / ${mins(line.p95_delay_s ?? 0)}`),
    ]);
    rows.push([t("road.kpi.bunching"), ifRan(pct(line.bunched_share ?? 0))]);
    rows.push([t("road.kpi.lostTraffic"), ifRan(mins(line.lost_traffic_s ?? 0))]);
    rows.push([t("road.kpi.lostSignals"), ifRan(mins(line.lost_signals_s ?? 0))]);
    const d = line.dwell;
    if (d) {
      rows.push([t("road.kpi.dwell"), `${mins(d.usual_s)} / ${mins(d.mean_s)}`]);
      if (d.stop) rows.push([t("road.kpi.longestDwell"), `${mins(d.longest_s)} · ${d.stop}`]);
    }
    const e = line.energy_use;
    if (e) {
      rows.push([t("road.kpi.energy"), `${e.kwh_per_km.toFixed(2)} kWh/km · ${e.kwh.toFixed(0)} kWh`]);
      if (e.min_charge_share !== null) rows.push([t("road.kpi.lowest"), pct(e.min_charge_share)]);
      rows.push([t("road.kpi.ranOut"), String(e.ran_out)]);
    }
    const runs = line.depot_runs;
    if (runs) {
      const km = (m: number) => (m / 1000).toFixed(1);
      const run = (m: number | null, drawn: number | null) =>
        m === null
          ? "–"
          : drawn === null
            ? withUnit(km(m), "km")
            : t("road.kpi.drawn", { km: km(m), drawn: km(drawn) });
      rows.push([t("road.kpi.depotOut"), run(runs.out_m, runs.out_drawn_m)]);
      rows.push([t("road.kpi.depotIn"), run(runs.in_m, runs.in_drawn_m)]);
      if (runs.rerouted > 0) rows.push([t("road.kpi.rerouted"), String(runs.rerouted)]);
    }
  }
  return (
    <section className="rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="flex items-center gap-2 font-semibold">
        <span className="inline-block h-3 w-3 rounded-full" style={{ background: line.color }} aria-hidden />
        {line.name}
      </h3>
      {line.problem ? (
        <p className="mt-1 text-xs text-red-700">
          {t("road.cannotRun", { problem: roadProblemText(t, line) })}
        </p>
      ) : (
        <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-slate-600">{k}</dt>
              <dd className="text-right tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {line.notes.map((n, i) => (
        <p key={i} className="mt-1 text-xs text-amber-800">
          {roadNoteText(t, n)}
        </p>
      ))}
    </section>
  );
}
