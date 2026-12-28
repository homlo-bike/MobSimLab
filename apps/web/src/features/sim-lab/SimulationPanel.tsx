/** The panel of a saved simulation in place of the Sim Lab's options: its buttons, steps, results and replays. */
import { useEffect, useId, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import { engineErrorText } from "../../i18n/engine";
import type { buildDrawnNetwork } from "../capacity/drawn";
import { RunResults } from "../capacity/CapacityResults";
import { isVerdict, verdictText } from "../capacity/capacityText";
import type { LineLoad } from "../capacity/loads";
import type { Parking } from "../capacity/systemReplay";
import { RunView as CalendarResults } from "../calendar-run/CalendarResults";
import type { Network } from "../railways/types";
import { ReplayPlayer } from "../road-sim/ReplayPlayer";
import { ReplayRiders } from "../road-sim/replayRiders";
import { ParquetDownload, Results as RoadResults } from "../road-sim/RoadResults";
import type { Replay } from "../road-sim/types";
import type { SavedStreetLine } from "../street-lines/saved";
import { CloseIcon, StopIcon, SyncIcon, TrashIcon } from "../../shell/icons";
import { type PreferencesDoc, vehicleVisualsFrom } from "../../workspace/preferences";
import { ObjectComments } from "../comments/Comments";
import { isGoing, type SimRidership, type SimulationDetail, type SimulationsApi } from "./api";
import { type ArchiveInputs, simulationLoads } from "./archive";
import { FerryResults } from "./FerryResults";
import { MovementReplay } from "./MovementReplay";
import { PeriodAdvice } from "./PeriodAdvice";
import { useReplayRidersSource } from "./replayRidersSource";
import { resumes, STATUS_TONE, useStepName } from "./simLabSteps";

/** No passenger loads (one object, so the results do not draw anew). */
const NO_LOADS: Record<string, LineLoad> = {};
const message = (e: unknown) => engineErrorText(e);

/** Purpose: what the Ridership step found, in one line: the day's trips and how many go by public transport. */
function RidershipLine({ found }: { found: SimRidership }) {
  const { t, language } = useI18n();
  const n = (v: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format(v);
  return (
    <p className="text-sm">
      <span className="font-semibold">{t("simlab.step.ridership")}</span>{" "}
      {t(found.quick ? "simlab.ridership.quick" : "simlab.ridership.full", {
        trips: n(found.totals.trips),
        transit: n(found.totals.by_mode.transit ?? 0),
        zones: n(found.zones_count),
      })}
    </p>
  );
}

/**
 * Purpose: a saved simulation in place of the Test tab's options: its status with Stop, Run again, Delete and
 * Close, its results (the day figures, each period's capacity and each street peak), and the replay of a time
 * of a day of the simulation years.
 */
export function SimulationPanel({
  sim,
  api,
  canRun,
  map,
  title,
  tagHidden,
  statusText,
  railway,
  preferences,
  streetLines,
  buildDrawn,
  today,
  parking,
  riders,
  onChanged,
  onError,
  onClose,
  onRemoved,
}: {
  sim: SimulationDetail;
  api: SimulationsApi;
  canRun: boolean;
  map: MapLibreMap | null;
  title: string;
  /** The run has a tag whose scenario was archived or deleted, so the map could not switch to it. */
  tagHidden: boolean;
  statusText: string;
  railway: Network | null;
  preferences: PreferencesDoc | null;
  streetLines: readonly SavedStreetLine[];
  buildDrawn: typeof buildDrawnNetwork;
  today: Date;
  parking: () => Promise<((line: number, vehicle: number) => Parking | null) | undefined>;
  /** What the passenger loads of a simulation run with the ridership estimates are worked out from. */
  riders: ArchiveInputs;
  onChanged: (r: SimulationDetail) => void;
  onError: (e: string | null) => void;
  onClose: () => void;
  onRemoved: (id: string) => void;
}) {
  const { t } = useI18n();
  // The passenger loads of each capacity period, for a simulation run with the ridership estimates: the server
  // runs the trains, and the loads are worked out here from the same estimate, as the system test did.
  const [periodLoads, setPeriodLoads] = useState<Record<string, Record<string, LineLoad>>>({});
  const ridersRef = useRef(riders);
  ridersRef.current = riders;
  const withRiders = sim.simulation.checks.ridership;
  const capacity = sim.result?.capacity;
  const steps = sim.result?.steps;
  useEffect(() => {
    if (!withRiders || !capacity) return;
    let live = true;
    void (async () => {
      const out: Record<string, Record<string, LineLoad>> = {};
      for (const [key, cap] of Object.entries(capacity)) {
        const step = steps?.find((x) => x.key === `capacity:${key}`);
        if (!cap.run || step?.from_s === undefined || step.to_s === undefined) continue;
        const w = { from_s: step.from_s, to_s: step.to_s };
        const found = await simulationLoads(
          ridersRef.current,
          cap.lines.map((l) => l.info),
          w,
        ).catch(() => null);
        if (found && Object.values(found).some((l) => l.daily > 0)) out[key] = found;
      }
      if (live) setPeriodLoads(out);
    })();
    return () => {
      live = false;
    };
    // Worked out again once what the loads come from has loaded: a run opened before the project's timetable,
    // estimate or demand run arrived would otherwise keep no loads (retest of 15 Dec).
  }, [
    withRiders,
    capacity,
    steps,
    riders.railway,
    riders.streetLines,
    riders.prefs,
    riders.ridership?.timetable,
    riders.ridership?.regions,
    riders.ridership?.doc,
    riders.ridership?.country,
    riders.demandRidership,
    riders.ownBoardings,
  ]);
  // The period whose crowding shows on the map: the first with loads, until the user picks another or none.
  const [crowdKey, setCrowdKey] = useState<string | null | undefined>(undefined);
  // The riders on board and the stations' passengers in the replays' pop-ups, worked out as the loads above are.
  const replayRiders = useReplayRidersSource(sim, riders, preferences);
  const shownCrowd = crowdKey === undefined ? (Object.keys(periodLoads)[0] ?? null) : crowdKey;
  // One loader per street peak, so the player does not load the replay again each time the page draws (O30).
  const loaders = useRef(new Map<string, () => Promise<Replay>>());
  const peakLoader = (peak: string) => {
    const key = `${sim.id}:${peak}`;
    let f = loaders.current.get(key);
    if (!f) {
      f = () => api.part<Replay>(sim.id, `road-${peak}`);
      loaders.current.set(key, f);
    }
    return f;
  };
  const id = useId();
  const stepName = useStepName();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const going = isGoing(sim);
  const r = sim.result;
  const act = async (f: () => Promise<SimulationDetail | void>, after?: () => void) => {
    onError(null);
    try {
      const x = await f();
      if (x) onChanged(x);
      after?.();
    } catch (e) {
      onError(message(e));
    }
  };
  const stepOf = (key: string) => r?.steps.find((s) => s.key === key);
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-base font-semibold">
            {title}
          </h2>
          {sim.tag && (
            <p className="bidi-name text-sm text-slate-700">{t("simlab.tag", { name: sim.tag.name })}</p>
          )}
          <span className={`tag mt-1 border ${STATUS_TONE[sim.status] ?? ""}`}>{statusText}</span>
        </div>
        <span className="flex shrink-0 gap-1">
          {canRun && going && !sim.cancelRequested && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t("road.stop")}
              onClick={() => void act(() => api.cancel(sim.id))}
            >
              <StopIcon />
            </button>
          )}
          {canRun && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t("road.again")}
              aria-disabled={going || undefined}
              data-hover-label={going ? `${t("road.again")}: ${t("simlab.stopFirst")}` : undefined}
              onClick={() => !going && void act(() => api.rerun(sim.id))}
            >
              <SyncIcon />
            </button>
          )}
          {canRun && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t("road.delete")}
              onClick={() => setConfirmDelete(true)}
            >
              <TrashIcon />
            </button>
          )}
          <button type="button" className="icon-btn" aria-label={t("road.close")} onClick={onClose}>
            <CloseIcon />
          </button>
        </span>
      </div>
      {confirmDelete && (
        <div
          role="alertdialog"
          aria-label={t("road.confirmDelete")}
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          <span>{t("road.confirmDelete")}</span>
          <span className="flex gap-2">
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() =>
                void act(
                  () => api.remove(sim.id),
                  () => onRemoved(sim.id),
                )
              }
            >
              {t("road.delete")}
            </button>
          </span>
        </div>
      )}
      {sim.tag && tagHidden && (
        <p role="status" className="bidi-name text-sm text-amber-900">
          {t("simlab.tagHidden", { name: sim.tag.name })}
        </p>
      )}
      {resumes(sim) && canRun && (
        <button
          type="button"
          className="btn btn-pri min-h-11 w-full"
          onClick={() => void act(() => api.resume(sim.id))}
        >
          {t("simlab.resume")}
        </button>
      )}
      {going && sim.progress && stepOf(sim.progress.key) && (
        <p role="status" className="text-sm text-slate-600">
          {t("simlab.step", {
            n: sim.progress.n,
            total: sim.progress.total,
            step: stepName(stepOf(sim.progress.key)!),
          })}
        </p>
      )}
      {sim.status === "failed" && sim.error && (
        <p role="alert" className="text-sm text-red-800">
          {t("road.failed", { error: sim.error })}
        </p>
      )}
      {sim.status === "paused" && sim.error && (
        <p role="status" className="text-sm text-amber-900">
          {sim.error}
        </p>
      )}
      {sim.status !== "failed" && r?.verdict && isVerdict(r.verdict) && (
        <p className="text-sm">
          <span className="font-semibold">{verdictText(r.verdict, t).title}</span>{" "}
          {verdictText(r.verdict, t).text}
        </p>
      )}
      {r?.ridership && <RidershipLine found={r.ridership} />}
      {r?.ridership_note && (
        <p className="text-sm text-slate-600">{t("simlab.ridership.note", { note: r.ridership_note })}</p>
      )}
      {r?.parts.some((p) => p.startsWith("movement-")) && (
        <ReplayRiders.Provider value={replayRiders}>
          <MovementReplay
            sim={sim}
            api={api}
            map={map}
            railway={railway}
            preferences={preferences}
            streetLines={streetLines}
            buildDrawn={buildDrawn}
            today={today}
            parking={parking}
          />
        </ReplayRiders.Provider>
      )}
      {r?.calendar && (
        <CalendarResults
          run={{ status: "done", error: null, progress: null, result: r.calendar, plan: sim.plan }}
        />
      )}
      {Object.entries(r?.capacity ?? {}).map(([key, cap]) =>
        cap.run ? (
          <section key={key} className="space-y-2">
            <h3 className="caps">
              {stepName(stepOf(`capacity:${key}`) ?? { key, kind: "capacity", period: key })}
            </h3>
            <PeriodAdvice
              run={cap.run}
              lines={cap.lines}
              loads={periodLoads[key] ?? NO_LOADS}
              railway={railway}
              streetLines={streetLines}
              map={map}
              crowdOnMap={shownCrowd === key}
              setCrowdOnMap={(on) => setCrowdKey(on ? key : null)}
            />
            <RunResults
              run={cap.run}
              lines={cap.lines}
              notes={cap.notes}
              loads={periodLoads[key] ?? NO_LOADS}
            />
          </section>
        ) : null,
      )}
      {Object.entries(r?.road ?? {}).map(([peak, found]) => (
        <section key={peak} className="space-y-2">
          <h3 className="caps">{stepName(stepOf(`road:${peak}`) ?? { key: peak, kind: "road", peak })}</h3>
          <RoadResults result={found} prefs={preferences?.values} map={map} />
          {sim.status === "done" && (
            <ParquetDownload
              result={found}
              loadReplay={() => api.part<Replay>(sim.id, `road-${peak}`)}
              name={`simulation-${peak}`}
            />
          )}
          {r?.parts.includes(`road-${peak}`) && (
            <ReplayRiders.Provider value={replayRiders}>
              <ReplayPlayer
                load={peakLoader(peak)}
                map={map}
                visuals={vehicleVisualsFrom({ values: {}, visuals: preferences?.visuals })}
                title={t("simlab.replay")}
              />
            </ReplayRiders.Provider>
          )}
        </section>
      ))}
      {Object.entries(r?.ferry ?? {}).map(([key, found]) => (
        <section key={`ferry-${key}`} className="space-y-2">
          <h3 className="caps">{stepName(stepOf(`ferry:${key}`) ?? { key, kind: "ferry", period: key })}</h3>
          <FerryResults result={found} />
        </section>
      ))}
      <ObjectComments type="simulation-run" id={sim.id} />
    </section>
  );
}
