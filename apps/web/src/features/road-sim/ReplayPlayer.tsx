/**
 * The replay player on the map (FR-SIM-06): play, pause, reset, speed and a time slider over a replay of
 * vehicles (replay.ts), drawn with deck.gl with a trail behind each (replayDeck.ts), with the legend of their colours. Used by the road simulation and the system test.
 * A click on a vehicle or station opens its pop-up (ReplayPicks.tsx).
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { engineErrorText } from "../../i18n/engine";
import { clock } from "../journey-planner/format";
import { VEHICLE_STATES, type VehicleState, type VehicleVisuals } from "../../workspace/preferences";
import { hasServiceTimes, replaySpan, TRAM_COLOR } from "./replay";
import { ReplayDeck } from "./replayDeck";
import { ReplayPicks } from "./ReplayPicks";
import type { Replay } from "./types";
import { useConsoleMessage } from "../../shell/messageConsole";

const SPEEDS = [1, 10, 30, 60, 120, 300] as const;
const message = (e: unknown) => engineErrorText(e);

/**
 * Purpose: the replay of a finished run on the map, with play, pause, reset, speed and a time slider.
 * Inputs: `load` gives the replay (called again only when it changes), the map, the vehicle colours, and an
 * optional heading and note under the legend.
 */
export function ReplayPlayer({
  load,
  map,
  visuals,
  title,
  startAt,
  children,
}: {
  /** The replay; null when there is nothing to show, which is no error (a project with only railways, say). */
  load: () => Promise<Replay | null>;
  map: MapLibreMap | null;
  visuals: VehicleVisuals;
  title?: string;
  /** The time shown first, s after midnight (within the replay); its first frame when absent. */
  startAt?: number;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [replay, setReplay] = useState<Replay | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(60);
  const last = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    load().then(
      (r) => {
        if (!live) return;
        setEmpty(r === null);
        if (!r) return;
        setReplay(r);
        const [a, b] = replaySpan(r);
        setTime(startAt === undefined ? a : Math.min(b, Math.max(a, startAt)));
      },
      (e: unknown) => live && setFailed(message(e)),
    );
    return () => {
      live = false;
    };
    // The time shown first is taken with each replay loaded, not when it changes on its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taken with each replay loaded
  }, [load]);

  const [deck, setDeck] = useState<ReplayDeck | null>(null);
  useEffect(() => {
    if (!map || !replay) return;
    const d = new ReplayDeck(map, replay);
    setDeck(d);
    return () => {
      setDeck(null);
      d.remove();
    };
  }, [map, replay]);

  useEffect(() => {
    deck?.setTime(time, visuals);
  }, [deck, time, visuals]);

  useEffect(() => {
    if (!playing || !replay) return;
    const end = replaySpan(replay)[1];
    let raf = 0;
    const tick = (now: number) => {
      const dt = last.current === null ? 0 : (now - last.current) / 1000;
      last.current = now;
      let stop = false;
      setTime((x) => {
        const next = Math.min(end, x + dt * speed);
        if (next >= end) stop = true;
        return next;
      });
      if (stop) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      last.current = null;
    };
  }, [playing, replay, speed]);

  // A line in the message console.
  useConsoleMessage("error", t("sim.road"), failed ? t("road.replay.failed", { error: failed }) : null);
  if (failed || empty) return null;
  if (!replay) return <p className="text-sm text-slate-600">{t("road.replay.loading")}</p>;
  const [a, b] = replaySpan(replay);
  return (
    <section className="space-y-2 rounded-[10px] border border-slate-200 bg-white px-3 py-2 text-sm">
      <h3 className="caps">{title ?? t("road.replay")}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={() => setPlaying((p) => !p)}>
          {playing ? t("road.pause") : t("road.play")}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setPlaying(false);
            setTime(a);
          }}
        >
          {t("road.reset")}
        </button>
        <label className="flex items-center gap-1">
          {t("road.speed")}
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="field">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <span className="ms-auto tabular-nums" aria-live="off">
          {clock(time)}
        </span>
      </div>
      <input
        type="range"
        className="w-full"
        min={a}
        max={b}
        step={replay.frame_s}
        value={time}
        aria-label={t("road.time")}
        onChange={(e) => setTime(Number(e.target.value))}
      />
      <VehicleLegend visuals={visuals} trams={replay.vehicles.some((v) => v.only_on_track)} />
      {!hasServiceTimes(replay) && <p className="text-xs text-slate-600">{t("road.replay.noService")}</p>}
      {children}
      {deck && map && <ReplayPicks deck={deck} map={map} replay={replay} visuals={visuals} />}
    </section>
  );
}

const STATE_LABEL = {
  on_time: "visuals.onTime",
  late: "visuals.late",
  very_late: "visuals.veryLate",
  out_of_service: "visuals.outOfService",
  parked: "visuals.parked",
} as const satisfies Record<VehicleState, MessageKey>;

/** Purpose: what each vehicle colour of the replay means, with the project's delays, and the railway's trams. */
function VehicleLegend({ visuals, trams }: { visuals: VehicleVisuals; trams: boolean }) {
  const { t } = useI18n();
  const text = (k: VehicleState) =>
    k === "on_time"
      ? t("visuals.legend.onTime", { min: visuals.on_time_min })
      : k === "late"
        ? t("visuals.legend.late", { from: visuals.on_time_min, to: visuals.late_min })
        : k === "very_late"
          ? t("visuals.legend.veryLate", { min: visuals.late_min })
          : t(STATE_LABEL[k]);
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-xs text-slate-700">
      {VEHICLE_STATES.map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full border border-white shadow-[0_0_0_1px_rgba(15,23,42,.25)]"
            style={{ background: visuals.colors[k] }}
          />
          {text(k)}
        </li>
      ))}
      {trams && (
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full border border-white shadow-[0_0_0_1px_rgba(15,23,42,.25)]"
            style={{ background: TRAM_COLOR }}
          />
          {t("road.tramLines.legend")}
        </li>
      )}
    </ul>
  );
}
