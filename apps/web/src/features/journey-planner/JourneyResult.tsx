import { tNow, useI18n } from "../../i18n/i18n";
import { fmtFare } from "../fares/FareTables";
import { clock, duration, minutes, part, PARTS } from "./format";
import type { JourneyFare } from "./stations";
import type { Journey, Leg, Plan } from "./types";

/** One line of the itinerary: a walk, a ride, or a change (walk and wait between two rides). */
type Step =
  | { kind: "walk"; at: number; text: string }
  | { kind: "park"; at: number; text: string }
  | { kind: "ride"; at: number; leg: Extract<Leg, { type: "ride" }> }
  | { kind: "change"; at: number; text: string };

/** Purpose: legs as design A's itinerary; the first wait is left out (it is in the tiles and the tip). */
function steps(j: Journey): Step[] {
  const out: Step[] = [];
  const legs = j.legs;
  for (let i = 0; i < legs.length; i++) {
    const l = legs[i]!;
    if (l.type === "ride") {
      out.push({ kind: "ride", at: l.start_s, leg: l });
    } else if (l.type === "park_ride") {
      out.push({
        kind: "park",
        at: l.start_s,
        text: tNow(l.mode === "car" ? "jp.driveTo" : "jp.cycleTo", {
          km: (l.distance_m / 1000).toFixed(1),
          to: l.to.name,
          time: duration(l.end_s - l.start_s - l.park_s),
          park: duration(l.park_s),
        }),
      });
    } else if (l.type === "walk" && l.kind !== "transfer") {
      const to = l.kind === "access" ? l.to.name : "B";
      const what =
        l.kind === "direct" ? tNow("jp.walkAll") : tNow("jp.walkTo", { m: Math.round(l.distance_m), to });
      out.push({
        kind: "walk",
        at: l.start_s,
        text: tNow("jp.stepTime", { what, time: duration(l.end_s - l.start_s) }),
      });
    } else if (l.type === "walk" || (l.type === "wait" && l.kind === "transfer")) {
      // A change: an optional transfer walk followed by an optional wait.
      const walk = l.type === "walk" ? l : null;
      const next = legs[i + 1];
      const wait = l.type === "wait" ? l : next?.type === "wait" && next.kind === "transfer" ? next : null;
      if (walk && wait) i++;
      const where = walk
        ? walk.to.platform_code
          ? tNow("jp.platform", { code: walk.to.platform_code })
          : walk.to.name
        : (wait!.at.platform_code ?? wait!.at.name);
      const parts = [
        walk && tNow("jp.walkPart", { time: duration(walk.end_s - walk.start_s) }),
        wait && tNow("jp.waitPart", { time: duration(wait.end_s - wait.start_s) }),
      ].filter(Boolean);
      out.push({
        kind: "change",
        at: l.start_s,
        text: tNow("jp.changeTo", { where, parts: parts.join(tNow("setup.x.sep")) }),
      });
    }
  }
  return out;
}

interface Props {
  journey: Journey;
  plan: Plan;
  arriveBy: boolean;
  fare: JourneyFare | null;
  farePrices: { currency: string | null; perIntl: number } | null;
  chosen: number;
  setChosen: (i: number) => void;
  /** Trips that end short of their line's last stop, by trip id: the stop they end at. */
  short: ReadonlyMap<string, string>;
}

/** Purpose: the journey found: its total, the time split, the fare, the alternatives and the itinerary. */
export function JourneyResult({
  journey,
  plan,
  arriveBy,
  fare,
  farePrices,
  chosen,
  setChosen,
  short,
}: Props) {
  const { t, tn } = useI18n();
  const parts = PARTS.filter(
    (p) =>
      (p.key !== "early_arrival_s" || arriveBy) &&
      (p.key !== "park_ride_s" || part(journey.breakdown, p.key) > 0),
  );
  return (
    <section aria-label={t("jp.result")} className="flex flex-col gap-3.5">
      <div className="flex items-baseline gap-2.5">
        <span className="text-4xl font-bold tracking-tight tabular-nums" data-testid="total">
          {duration(journey.total_s)}
        </span>
        <span className="text-[13px] text-slate-600">
          {clock(journey.depart_s)} → {clock(journey.arrive_s)} · {tn("jp.changes", journey.transfers)}
        </span>
      </div>
      <div className="flex h-3.5 gap-0.5 overflow-hidden rounded" role="img" aria-label={t("jp.timeSplit")}>
        {parts
          .filter((p) => part(journey.breakdown, p.key) > 0)
          .map((p) => (
            <div
              key={p.key}
              title={t("jp.partTitle", {
                label: t(p.label),
                time: duration(part(journey.breakdown, p.key)),
              })}
              style={{
                width: `${(part(journey.breakdown, p.key) / journey.total_s) * 100}%`,
                background: p.color,
              }}
            />
          ))}
      </div>
      <dl
        className="grid gap-1.5 text-[11px] text-slate-600"
        style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}
      >
        {parts.map((p) => (
          <div key={p.key} className="flex flex-col-reverse gap-0.5">
            <dt>{t(p.short)}</dt>
            <dd className="flex items-center gap-1 text-[15px] font-semibold tabular-nums text-slate-900">
              <span
                className="inline-block h-2 w-2 rounded-sm"
                style={{ background: p.color }}
                aria-hidden="true"
              />
              {minutes(part(journey.breakdown, p.key))}
            </dd>
          </div>
        ))}
      </dl>
      {journey.rides > 0 && journey.leave_s > journey.depart_s && (
        <p className="rounded-lg bg-blue-50 px-3 py-2.5 text-[13px] text-blue-900">
          {t("jp.leaveAt", { time: clock(journey.leave_s), total: duration(journey.door_to_door_s) })}
        </p>
      )}
      {fare && (
        <p className="text-[13px]" data-testid="fare">
          {t(`jp.fare.${fare.structure}`, {
            fare: farePrices
              ? fmtFare(fare.intl * farePrices.perIntl, farePrices.currency)
              : t("jp.fareIntl", { v: fare.intl.toFixed(2) }),
            zones: fare.zones,
            km: fare.km.toFixed(1),
          })}
          {!farePrices && <span className="block text-xs text-slate-600">{t("jp.fareIntlNote")}</span>}
        </p>
      )}
      {plan.journeys.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("jp.alternatives")}>
          {plan.journeys.map((j, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === chosen}
              onClick={() => setChosen(i)}
              className={`h-7 rounded-md border px-2 text-xs ${i === chosen ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 hover:bg-slate-50"}`}
            >
              {duration(j.total_s)} · {j.rides === 0 ? t("jp.walk") : tn("jp.changes", j.transfers)}
            </button>
          ))}
        </div>
      )}
      <ol aria-label={t("jp.itinerary")} className="flex flex-col text-[13px]">
        {steps(journey).map((s, i) => (
          <li key={i} className="flex gap-3 py-1.5">
            <span className="w-11 shrink-0 tabular-nums text-slate-600">{clock(s.at)}</span>
            {s.kind === "ride" ? (
              <span>
                <span
                  className="me-1 rounded px-1.5 py-px text-xs font-bold text-white"
                  style={{ background: `#${s.leg.route_color ?? "1f2937"}` }}
                >
                  {s.leg.route_short_name}
                </span>
                {s.leg.from.name} → <b className="font-semibold">{s.leg.to.name}</b> ·{" "}
                {duration(s.leg.end_s - s.leg.start_s)}
                {s.leg.intermediate_stops > 0 && t("setup.x.sep") + tn("jp.stops", s.leg.intermediate_stops)}
                {s.leg.guaranteed && <span className="ms-1 text-emerald-700">{t("jp.timed")}</span>}
                {short.has(s.leg.trip_id) && (
                  <span className="ms-1 text-amber-800">
                    {t("jp.shortTrip", { end: short.get(s.leg.trip_id)! })}
                  </span>
                )}
              </span>
            ) : (
              <span>{s.text}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
