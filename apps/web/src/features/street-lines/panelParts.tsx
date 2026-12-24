import { useId, useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { HelpIcon } from "../../shell/icons";
import { withUnit } from "../../i18n/units";
import { formatLength } from "./geojson";
import type { LineView } from "./types";

/** Purpose: seconds with one decimal under a minute, else whole minutes and seconds. */
export function seconds(s: number): string {
  if (s < 60) return withUnit(s.toFixed(1), "s");
  const m = Math.floor(s / 60);
  return `${withUnit(m, "min")} ${withUnit(Math.round(s - m * 60), "s")}`;
}

/** Purpose: clock time of seconds after midnight, "08:00". */
export function clock(s: number): string {
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Purpose: a section of the line panel: a small heading over its content, with its explanation (`note`) behind a
 * (?) button beside the heading.
 */
export function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 border-t border-slate-200 pt-3">
      <HelpHead title={title} note={note}>
        <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">{title}</h3>
      </HelpHead>
      {children}
    </section>
  );
}

/**
 * Purpose: a heading with its explanation hidden behind a (?) button, shown and hidden again with it, so the panel
 * stays short (the depot panel's sections do the same). Without a note: the heading alone.
 */
export function HelpHead({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!note) return <>{children}</>;
  return (
    <div>
      <div className="flex items-center gap-1">
        {children}
        <button
          type="button"
          // As tall as the heading, so the (?) does not push the section down (the button stays 40 px to tap).
          className="icon-btn -my-3 text-slate-500"
          aria-label={t("depot.about", { section: title })}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
        >
          <HelpIcon size={16} />
        </button>
      </div>
      <p id={id} hidden={!open} className="text-xs text-slate-600">
        {note}
      </p>
    </div>
  );
}

/**
 * Purpose: how much of the circuit runs in main-road traffic or in bus lanes, and the delay that adds to
 * the running time (street setups from the GIS tab change it), and how direct each direction is (route length
 * over the straight distance between its end stops).
 */
export function Reliability({ view }: { view: LineView }) {
  const { t } = useI18n();
  const mixed = view.mixed_traffic_m ?? 0;
  const lanes = view.bus_lane_m ?? 0;
  const delayMin = (view.traffic_delay_s ?? 0) / 60;
  const streets = (view.mixed_streets ?? []).filter((m) => m.name).slice(0, 4);
  // Lights, stop signs and zebras on the circuit, and the wait they add to the running time.
  const jw = view.junction_waits;
  const junctionMin = (jw?.wait_s ?? 0) / 60;
  const junctionParts = jw
    ? (
        [
          ["street.junctionSignals", jw.signals],
          ["street.junctionStops", jw.stops],
          ["street.junctionAllWay", jw.all_way_stops],
          ["street.junctionZebras", jw.zebras],
        ] as const
      )
        .filter(([, n]) => n > 0)
        .map(([key, n]) => t(key, { count: n }))
    : [];
  // Route length over the straight distance between the end stops, per direction (circular and short lines have none).
  const stopName = (id: number | undefined) => view.points.find((p) => p.id === id)?.name ?? "";
  const directness = (view.directions ?? []).flatMap((d) =>
    d.directness == null
      ? []
      : [`${d.directness.toFixed(2)}× ${stopName(d.stops[0])} → ${stopName(d.stops[d.stops.length - 1])}`],
  );
  return (
    <section
      aria-label={t("street.reliability")}
      className="flex flex-col gap-1 rounded-md bg-slate-50 p-2 text-xs text-slate-700"
    >
      <p>
        <b className="font-semibold">{t("street.reliability")}:</b>{" "}
        {t("street.reliabilityFacts", { mixed: formatLength(mixed), lanes: formatLength(lanes) })}
        {delayMin >= 0.05 ? ` · ${t("street.reliabilityDelay", { min: delayMin.toFixed(1) })}` : ""}.
      </p>
      {junctionParts.length > 0 && (
        <p>
          <b className="font-semibold">{t("street.junctionWaits")}:</b> {junctionParts.join(" · ")}
          {junctionMin >= 0.05 ? ` · ${t("street.junctionWaitMin", { min: junctionMin.toFixed(1) })}` : ""}.
        </p>
      )}
      {mixed > 0 && (
        <p className="text-slate-600">
          {streets.length
            ? `${t("street.inTrafficOn", { streets: streets.map((m) => m.name).join(", ") })} `
            : ""}
          {t("street.giveBusLane")}
        </p>
      )}
      {directness.length > 0 && (
        <p>
          <b className="font-semibold">{t("street.directness")}:</b> {directness.join(" · ")}
        </p>
      )}
    </section>
  );
}

/** Purpose: a number field with its label and unit; a value below 0 or not a number gives 0. */
export function NumberField({
  label,
  value,
  unit,
  onChange,
  step = 1,
}: {
  label: string;
  value: number;
  unit: string;
  onChange: (v: number) => void;
  step?: number;
}) {
  return (
    <label className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <input
          type="number"
          min={0}
          step={step}
          value={value}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
          className="w-20 rounded border border-slate-300 px-1 py-0.5 text-end"
        />
        <span className="w-6 text-slate-500">{unit}</span>
      </span>
    </label>
  );
}
