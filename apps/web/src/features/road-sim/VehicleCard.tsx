/**
 * What the replay pop-up of a vehicle shows (ReplayPicks.tsx puts it in the card): the model with its side view,
 * seats and places, what it is doing and how late, its speed and charge, its next three stops and the end of its
 * trip, and how long until its next arrival, the end of its service and its return to the depot, all at the
 * replay's clock. A Follow button keeps the map on it. How full it is shows only when the run saved the riders of
 * each link and hour (`riders`); until then the row is left out.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/en";
import { withUnit } from "../../i18n/units";
import { duration } from "../journey-planner/format";
import { RETIRED_CONSISTS, trainById } from "../railways/serviceLines";
import { vehicleById } from "../street-lines/service";
import { useModeLabel } from "../schematic/common";
import { VehicleSideView } from "../fleet/VehicleSideView";
import { vehicleSeats } from "../fleet/seats";
import type { VehicleState, VehicleVisuals } from "../../workspace/preferences";
import { replaySize, vehiclesAt } from "./replay";
import type { ReplayDeck } from "./replayDeck";
import {
  type Ahead,
  type Call,
  CALL_FIRST,
  CALL_LAST,
  callStop,
  type Crowding,
  delayAt,
  type HourLinkRiders,
  nextCalls,
  type NextCall,
  ridersOnBoard,
  vehicleCalls,
  vehicleStatus,
  vehicleTimes,
  type VehicleStatus,
} from "./replayInfo";
import { usePhoneLayout } from "./ReplayPopup";
import { useReplayClock } from "./useReplayClock";
import type { Replay } from "./types";

type ReplayVehicle = Replay["vehicles"][number];

/** The catalogue vehicle a replay vehicle is, with what the card says of it. */
export interface VehicleModel {
  id: string;
  name: string;
  mode: string;
  /** One unit, m. */
  length_m: number;
  top_speed_kmh: number;
  energy: string | null;
  /** Places of one unit: seats and standing at the planning density. */
  capacity: number;
  /** Units coupled: the replay's train length over one unit's, at least 1. */
  units: number;
}

/**
 * Purpose: the catalogue vehicle a replay vehicle is (a street vehicle or a train, the project's own included),
 * and how many units run coupled; null without a catalogue id or when the catalogue no longer has it.
 */
export function vehicleModel(r: Replay, v: ReplayVehicle): VehicleModel | null {
  if (!v.catalogue) return null;
  // An old coupled-train id: its unit, so its seats and side view are found (the units come from the length).
  const id = RETIRED_CONSISTS[v.catalogue]?.[0] ?? v.catalogue;
  const street = vehicleById(id);
  const train = street ? null : trainById(id);
  const c = street ?? train;
  if (!c || !(c.length_m > 0)) return null;
  const line = r.lines.find((l) => l.index === v.line);
  const units = line?.length_m ? Math.max(1, Math.round(replaySize(r, v.line)[0] / c.length_m)) : 1;
  return {
    id: c.id,
    name: c.name,
    mode: c.mode,
    length_m: c.length_m,
    top_speed_kmh: c.top_speed_kmh,
    energy: street ? street.energy : null,
    capacity: c.capacity,
    units,
  };
}

/**
 * Purpose: the call the vehicle's current trip ends at, from call `from` on: the last before the next trip's first
 * stop (`CALL_FIRST`), the call that ends its service (`CALL_LAST`), a call followed by the same stop (a train
 * turning at its terminus: the rail engine marks no first stops) or its last call.
 */
export function tripEnd<C extends Call>(calls: readonly C[], from: number): C | null {
  for (let i = Math.max(0, from); i < calls.length; i++) {
    const c = calls[i]!;
    const n = calls[i + 1];
    if (!n || c.kind === CALL_LAST || n.kind === CALL_FIRST || (c.stop !== null && c.stop === n.stop))
      return c;
  }
  return null;
}

/** Purpose: the colour state of a vehicle's punctuality chip, as the map colours it (`replay.ts` `vehicleState`). */
export function statusState(
  status: VehicleStatus | null,
  delayS: number,
  visuals: VehicleVisuals,
): VehicleState {
  if (status === "parked") return "parked";
  if (status !== "in_service") return "out_of_service";
  if (delayS <= visuals.on_time_min * 60) return "on_time";
  return delayS <= visuals.late_min * 60 ? "late" : "very_late";
}

const STATUS: Record<VehicleStatus, MessageKey> = {
  parked: "rv.status.parked",
  to_service: "rv.status.toService",
  in_service: "rv.status.inService",
  to_depot: "rv.status.toDepot",
};

/** The bar's colour for each level: the map legend's on time, late and very late hues. */
const CROWDING_BAR: Record<Crowding, string> = {
  seats_free: "bg-green-600",
  standing: "bg-amber-500",
  full: "bg-red-600",
};

const CROWDING: Record<Crowding, MessageKey> = {
  seats_free: "rv.crowding.seats_free",
  standing: "rv.crowding.standing",
  full: "rv.crowding.full",
};

/** Moves the map less than this, degrees, are not worth a jump while following. */
const SAME_PLACE = 1e-7;

export function VehicleCard({
  replay,
  deck,
  map,
  id,
  riders,
  visuals: shownVisuals,
}: {
  replay: Replay;
  deck: ReplayDeck;
  map: MapLibreMap;
  id: string;
  /** The riders of each link and hour saved with the run; absent until the run saves them (no crowding row). */
  riders?: HourLinkRiders;
  /** The project's vehicle colours and delays, as the replay draws them; else those the replay was drawn with last. */
  visuals?: VehicleVisuals;
}) {
  const { t } = useI18n();
  const modeLabel = useModeLabel();
  const phone = usePhoneLayout();
  const nextId = useId();
  const now = useReplayClock(deck);
  const v = useMemo(() => replay.vehicles.find((x) => x.id === id) ?? null, [replay, id]);
  const calls = useMemo(() => (v ? vehicleCalls(replay, v) : []), [replay, v]);
  const model = useMemo(() => (v ? vehicleModel(replay, v) : null), [replay, v]);
  const line = v ? replay.lines.find((l) => l.index === v.line) : undefined;

  const [seats, setSeats] = useState<{ id: string; seats: number | null } | null>(null);
  useEffect(() => {
    if (!model) return;
    let live = true;
    vehicleSeats(model.id).then(
      (n) => live && setSeats({ id: model.id, seats: n }),
      () => live && setSeats({ id: model.id, seats: null }),
    );
    return () => {
      live = false;
    };
  }, [model]);
  const unitSeats = seats && model && seats.id === model.id ? seats.seats : null;

  const [following, setFollowing] = useState(false);
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (!following) return;
    const follow = () => {
      const at = deck.selectedAt();
      if (!at) return;
      // Only when the vehicle moved: the map's own move draws the replay again, which calls this again.
      const key = `${at[0].toFixed(7)},${at[1].toFixed(7)}`;
      if (key === followed.current) return;
      followed.current = key;
      const c = map.getCenter().toArray();
      if (Math.abs(c[0] - at[0]) < SAME_PLACE && Math.abs(c[1] - at[1]) < SAME_PLACE) return;
      // On a phone the sheet covers the lower half: keep the vehicle in the half above it.
      map.easeTo({ center: at, offset: [0, phone ? -window.innerHeight / 4 : 0], duration: 0 });
    };
    const stopFollowing = () => setFollowing(false);
    follow();
    const stop = deck.onDraw(follow);
    map.on("dragstart", stopFollowing);
    return () => {
      stop();
      map.off("dragstart", stopFollowing);
      followed.current = null;
    };
  }, [following, deck, map, phone]);

  if (!v) return null;
  const time = now ?? replay.begin;
  const visuals = shownVisuals ?? deck.visuals();
  const status = vehicleStatus(replay, v, time, calls);
  const delay = delayAt(calls, time);
  const live = vehiclesAt({ ...replay, vehicles: [v] }, time)[0];
  const times = vehicleTimes(replay, v, time, calls);
  const moving = status === "to_service" || status === "in_service";
  const ahead = moving ? nextCalls(calls, time, calls.length) : [];
  // Over the calls ahead only, so a stop passed without a recorded stop cannot hide the end of the trip.
  const end = tripEnd(ahead, 0);
  // The next three stops before the end of this trip; the end station follows them.
  const shown = ahead.filter((c) => !end || c.index < end.index).slice(0, 3);
  const noStops = !Array.isArray(replay.stops) && calls.length > 0;

  const places = model ? model.capacity * model.units : null;
  const allSeats = unitSeats !== null && model ? unitSeats * model.units : null;
  const onBoard =
    riders && places ? ridersOnBoard(calls, time, status, riders, { places, seats: allSeats }) : null;
  const crowd = onBoard?.level ?? null;

  const delayText = () => {
    const min = Math.max(1, Math.round(Math.abs(delay) / 60));
    if (delay > (visuals?.on_time_min ?? 1) * 60) return t("rv.late", { min });
    if (delay <= -60) return t("rv.early", { min });
    return t("rv.onTime");
  };
  const statusText = status
    ? status === "in_service"
      ? t("rv.statusDelay", { status: t(STATUS[status]), delay: delayText() })
      : t(STATUS[status])
    : null;
  const chipColour = visuals && status ? visuals.colors[statusState(status, delay, visuals)] : null;

  const stopName = (c: Call) => {
    const st = callStop(replay, c);
    if (!st) return "—";
    // Isolated, so a Latin name keeps its order in an Arabic sentence (and an Arabic one in a Latin sentence).
    const name = `\u2068${st.name}\u2069`;
    return st.platform ? t("rv.platform", { stop: name, platform: st.platform }) : name;
  };
  // How long until then, without the clock time: the replay's clock is on the player.
  const when = (inS: number) => t("rv.in", { wait: duration(Math.max(0, inS)) });
  const callWhen = (c: NextCall) => (c.here ? t("rv.here") : c.arrive_in !== null ? when(c.arrive_in) : "—");
  const aheadText = (a: Ahead) => when(a.in_s);

  const row = "flex items-baseline justify-between gap-3 border-t border-slate-100 py-1.5";
  const timeRows: [MessageKey, Ahead | null][] = [
    ["rv.nextArrival", times.next_arrival],
    ["rv.endOfService", times.end_of_service],
    ["rv.depot", times.depot],
  ];

  return (
    <div className="flex flex-col gap-3" data-testid="vehicle-card">
      {model ? (
        <div className="flex flex-col gap-1.5">
          <div>
            <p className="bidi-name m-0 font-medium break-words">{model.name}</p>
            <p className="m-0 text-xs text-slate-600">
              {[
                modeLabel(model.mode),
                t("rv.specs", {
                  length: withUnit(Math.round(model.length_m * model.units * 10) / 10, "m"),
                  speed: withUnit(Math.round(model.top_speed_kmh), "km/h"),
                }),
                model.units > 1 ? t("rv.coupled", { units: model.units }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <VehicleSideView
            vehicleId={model.id}
            name={model.name}
            lengthM={model.length_m}
            colour={line?.color ?? ""}
            units={model.units}
          />
          <p className="m-0 text-xs text-slate-700">
            {[allSeats !== null ? t("rv.seats", { n: allSeats }) : null, t("rv.places", { n: places ?? 0 })]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      ) : (
        <p className="m-0 text-xs text-slate-600">{t("rv.noModel")}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {statusText && (
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 px-2 py-0.5 text-xs font-semibold"
            data-testid="vehicle-status"
          >
            {chipColour && (
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-white shadow-[0_0_0_1px_rgba(15,23,42,.25)]"
                style={{ background: chipColour }}
              />
            )}
            {statusText}
          </span>
        )}
        <button
          type="button"
          className="btn ms-auto"
          aria-pressed={following}
          onClick={() => setFollowing((f) => !f)}
        >
          {following && <span aria-hidden="true">✓ </span>}
          {t("rv.follow")}
        </button>
      </div>

      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-1">
        <div>
          <dt className="caps">{t("rv.speed")}</dt>
          <dd className="m-0 text-base font-semibold tabular-nums">
            {withUnit(Math.round(live?.speed_kmh ?? 0), "km/h")}
          </dd>
        </div>
        {live?.charge != null && (
          <div>
            <dt className="caps">{t("rv.charge")}</dt>
            <dd className="m-0 text-base font-semibold tabular-nums">{Math.round(live.charge)} %</dd>
          </div>
        )}
        {crowd && (
          <div className="col-span-2" data-testid="vehicle-crowding">
            <dt className="caps">{t("rv.crowding")}</dt>
            <dd className="m-0">
              <span className="font-semibold">{t(CROWDING[crowd])}</span>{" "}
              <span className="text-xs text-slate-600">{t("rv.estimated")}</span>
              {/* How much of its places are taken, with a mark where the seats end; the words above say it too. */}
              <div
                aria-hidden="true"
                className="relative mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200"
              >
                <div
                  data-testid="vehicle-crowding-bar"
                  className={`h-full rounded-full ${CROWDING_BAR[crowd]}`}
                  style={{ width: `${Math.min(100, Math.round((onBoard?.share_of_places ?? 0) * 100))}%` }}
                />
                {allSeats !== null && places ? (
                  <span
                    className="absolute inset-y-0 w-px bg-slate-500"
                    style={{ insetInlineStart: `${Math.min(100, (allSeats / places) * 100)}%` }}
                  />
                ) : null}
              </div>
            </dd>
          </div>
        )}
      </dl>

      {(shown.length > 0 || end) && (
        <section aria-labelledby={nextId}>
          <h3 id={nextId} className="caps m-0">
            {t("rv.nextStops")}
          </h3>
          <ul className="m-0 list-none p-0">
            {shown.map((c) => (
              <li key={c.index} className={row}>
                <span className="min-w-0 break-words">{stopName(c)}</span>
                <span className="shrink-0 text-end tabular-nums">{callWhen(c)}</span>
              </li>
            ))}
            {end && (
              <li className={`${row} font-semibold`}>
                <span className="min-w-0 break-words">{t("rv.endStation", { stop: stopName(end) })}</span>
                <span className="shrink-0 text-end tabular-nums">{callWhen(end)}</span>
              </li>
            )}
          </ul>
          {noStops && <p className="m-0 mt-1 text-xs text-slate-600">{t("rv.rerun")}</p>}
        </section>
      )}

      {timeRows.some(([, a]) => a) && (
        <dl className="m-0 border-t border-slate-200 pt-2 text-xs">
          {timeRows.map(([label, a]) =>
            a ? (
              <div key={label} className="flex items-baseline justify-between gap-3 py-0.5">
                <dt className="text-slate-600">{t(label)}</dt>
                <dd className="m-0 text-end tabular-nums">{aheadText(a)}</dd>
              </div>
            ) : null,
          )}
        </dl>
      )}
    </div>
  );
}
