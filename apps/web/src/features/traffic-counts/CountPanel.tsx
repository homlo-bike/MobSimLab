/**
 * Traffic counts in the GIS tab (#286): the counts on a tapped street or junction with a form to add one, and the
 * list of the project's counts with the CSV uploads of counts and of a car matrix. Road runs whose background
 * traffic comes from a car matrix fit it to these counts.
 */
import { useState } from "react";
import { tNow, useI18n } from "../../i18n/i18n";
import { clock, parseClock } from "../journey-planner/format";
import type { LonLat } from "../street-lines/types";
import { MAX_COUNTS, parseCountsCsv, parseMatrixCsv } from "./csv";
import type { TrafficCount, TrafficCountsDoc } from "./types";

const COMPASS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;

/** Purpose: a direction as the nearest of eight compass words (`count.towards.*`). */
export function compass(deg: number): (typeof COMPASS)[number] {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

/** Purpose: a new count id. */
export function newCountId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Purpose: the direction from one point to another, degrees from north. */
export function bearingOf(a: LonLat, b: LonLat): number {
  const r = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x =
    Math.cos(a[1] * r) * Math.sin(b[1] * r) -
    Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return (((Math.atan2(y, x) / r) % 360) + 360) % 360;
}

/** Where a count goes: a street (its way, with the directions it can be driven) or a junction. */
export interface CountTarget {
  kind: "street" | "junction";
  name: string;
  way?: number;
  nodes?: number[];
  lonlat: LonLat;
  /** The directions cars drive on the street, degrees from north (one for a one-way street). */
  directions: number[];
}

/** Purpose: whether a count is on a target (the same way, or the same junction). */
export function countsAt(counts: readonly TrafficCount[], target: CountTarget): TrafficCount[] {
  return counts.filter((c) =>
    target.kind === "street"
      ? c.kind === "street" && c.way === target.way
      : c.kind === "junction" && !!c.nodes && c.nodes.join(",") === (target.nodes ?? []).join(","),
  );
}

/** Purpose: a count's line in a list: its window and cars, with the direction for a one-way count. */
function CountLine({ c }: { c: TrafficCount }) {
  const { t } = useI18n();
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-medium">
        {c.name || t(c.kind === "junction" ? "count.junction" : "count.street")}
      </span>
      <span className="block text-xs text-slate-600">
        {t("count.window", {
          from: clock(c.from_s),
          to: c.to_s >= 86_400 ? "24:00" : clock(c.to_s),
          cars: Math.round(c.cars),
        })}
        {c.towards_deg !== null && ` · ${t(`count.towards.${compass(c.towards_deg)}`)}`}
      </span>
    </span>
  );
}

/** Purpose: the counts on a tapped street or junction, and a form to add one. */
export function CountForm({
  target,
  counts,
  editable,
  onChange,
}: {
  target: CountTarget;
  counts: readonly TrafficCount[];
  editable: boolean;
  onChange: (counts: TrafficCount[]) => void;
}) {
  const { t } = useI18n();
  const here = countsAt(counts, target);
  const [dir, setDir] = useState<string>(
    target.directions.length === 1 ? String(target.directions[0]) : "both",
  );
  const [from, setFrom] = useState("07:00");
  const [to, setTo] = useState("08:00");
  const [cars, setCars] = useState("");
  const a = parseClock(from);
  const b = to.trim() === "24:00" ? 86_400 : parseClock(to);
  const n = Number(cars);
  const ok = a !== null && b !== null && b > a && cars.trim() !== "" && Number.isFinite(n) && n >= 0;
  const add = () => {
    if (!ok) return;
    onChange([
      ...counts,
      {
        id: newCountId(),
        name: target.name,
        kind: target.kind,
        ...(target.way !== undefined ? { way: target.way } : {}),
        ...(target.nodes ? { nodes: target.nodes } : {}),
        lonlat: target.lonlat,
        towards_deg: target.kind === "junction" || dir === "both" ? null : Number(dir),
        from_s: a,
        to_s: b,
        cars: n,
      },
    ]);
    setCars("");
  };
  return (
    <section aria-label={t("count.title")} className="flex flex-col gap-1.5 border-t border-slate-200 pt-2">
      <h4 className="caps">{t("count.title")}</h4>
      {here.length > 0 ? (
        <ul className="flex flex-col">
          {here.map((c) => (
            <li key={c.id} className="flex min-h-11 items-center gap-2 text-sm">
              <CountLine c={c} />
              {editable && (
                <button
                  type="button"
                  className="btn min-h-11 min-w-11 px-0"
                  aria-label={t("count.remove")}
                  onClick={() => onChange(counts.filter((x) => x.id !== c.id))}
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-slate-500">{t("count.none")}</p>
      )}
      {editable && counts.length < MAX_COUNTS && (
        <div className="flex flex-col gap-1.5">
          {target.kind === "street" && (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">{t("count.direction")}</span>
              <select className="input min-h-11" value={dir} onChange={(e) => setDir(e.target.value)}>
                {target.directions.length > 1 && <option value="both">{t("count.both")}</option>}
                {target.directions.map((d) => (
                  <option key={d} value={String(d)}>
                    {t(`count.towards.${compass(d)}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-1">
              <span>{t("count.from")}</span>
              <input className="input min-h-11 w-20" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="flex items-center gap-1">
              <span>{t("count.to")}</span>
              <input className="input min-h-11 w-20" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            <label className="flex items-center gap-1">
              <span>{t("count.cars")}</span>
              <input
                className="input min-h-11 w-24"
                type="number"
                min={0}
                inputMode="numeric"
                value={cars}
                onChange={(e) => setCars(e.target.value)}
              />
            </label>
          </div>
          <button type="button" className="btn min-h-11 self-start" disabled={!ok} onClick={add}>
            {t("count.add")}
          </button>
          <p className="text-xs text-slate-500">
            {t(target.kind === "junction" ? "count.junctionNote" : "count.streetNote")}
          </p>
        </div>
      )}
    </section>
  );
}

/** Purpose: the project's counts with the CSV uploads, and the uploaded car matrix. */
export function CountList({
  doc,
  editable,
  onChange,
  onShow,
}: {
  doc: TrafficCountsDoc;
  editable: boolean;
  onChange: (doc: TrafficCountsDoc) => void;
  onShow?: (at: LonLat) => void;
}) {
  const { t } = useI18n();
  const [notes, setNotes] = useState<string[]>([]);
  const counts = doc.counts;
  const read = async (f: File) => (typeof f.text === "function" ? f.text() : new Response(f).text());
  const report = (bad: number[], capped: boolean, max: number) => {
    const out: string[] = [];
    if (bad.length)
      out.push(
        tNow(bad.length > 10 ? "count.csv.badMore" : "count.csv.bad", {
          rows: bad.slice(0, 10).join(", "),
          more: bad.length - 10,
        }),
      );
    if (capped) out.push(tNow("count.csv.capped", { max }));
    return out;
  };
  const uploadCounts = async (f: File) => {
    const r = parseCountsCsv(await read(f), newCountId);
    const room = Math.max(0, MAX_COUNTS - counts.length);
    onChange({ ...doc, counts: [...counts, ...r.items.slice(0, room)] });
    setNotes([
      tNow("count.csv.read", { count: Math.min(room, r.items.length) }),
      ...report(r.bad, r.capped || r.items.length > room, MAX_COUNTS),
    ]);
  };
  const uploadMatrix = async (f: File) => {
    const r = parseMatrixCsv(await read(f), f.name);
    if (r.items.length) onChange({ ...doc, matrix: r.matrix });
    setNotes([tNow("count.matrix.read", { count: r.items.length }), ...report(r.bad, r.capped, 200_000)]);
  };
  const file = (label: string, on: (f: File) => Promise<void>) => (
    <label className="btn min-h-11 cursor-pointer">
      {label}
      <input
        type="file"
        accept=".csv,text/csv,text/plain"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void on(f);
        }}
      />
    </label>
  );
  return (
    <section aria-label={t("count.listTitle", { count: counts.length })} className="flex flex-col gap-1.5">
      <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
        {t("count.listTitle", { count: counts.length })}
      </h3>
      {counts.length === 0 ? (
        <p className="text-sm text-slate-600">{t("count.listEmpty")}</p>
      ) : (
        <ul className="flex max-h-72 flex-col overflow-y-auto">
          {counts.map((c) => (
            <li key={c.id} className="flex min-h-11 items-center gap-1 text-sm">
              <button
                type="button"
                className="flex min-h-11 min-w-0 flex-1 items-center rounded-lg px-2 text-start hover:bg-slate-100"
                onClick={() => onShow?.(c.lonlat)}
              >
                <CountLine c={c} />
              </button>
              {editable && (
                <button
                  type="button"
                  className="btn min-h-11 min-w-11 px-0"
                  aria-label={t("count.remove")}
                  onClick={() => onChange({ ...doc, counts: counts.filter((x) => x.id !== c.id) })}
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className="flex flex-wrap gap-2">
          {file(t("count.upload"), uploadCounts)}
          {counts.length > 0 && (
            <button type="button" className="btn min-h-11" onClick={() => onChange({ ...doc, counts: [] })}>
              {t("count.removeAll")}
            </button>
          )}
        </div>
      )}
      <p className="text-xs text-slate-500">{t("count.csvNote")}</p>
      <h3 className="mt-1 text-xs font-semibold tracking-wider text-slate-500 uppercase">
        {t("count.matrix")}
      </h3>
      {doc.matrix ? (
        <p className="text-sm text-slate-700">
          {t("count.matrix.file", { name: doc.matrix.name, count: doc.matrix.rows.length })}
        </p>
      ) : (
        <p className="text-sm text-slate-600">{t("count.matrix.none")}</p>
      )}
      {editable && (
        <div className="flex flex-wrap gap-2">
          {file(t("count.matrix.upload"), uploadMatrix)}
          {doc.matrix && (
            <button type="button" className="btn min-h-11" onClick={() => onChange({ counts })}>
              {t("count.matrix.remove")}
            </button>
          )}
        </div>
      )}
      <p className="text-xs text-slate-500">{t("count.matrix.note")}</p>
      {notes.length > 0 && (
        <ul role="status" className="text-xs text-slate-700">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
