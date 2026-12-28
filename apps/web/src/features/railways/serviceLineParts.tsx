import { useState } from "react";
import { useI18n } from "../../i18n/i18n";
import { fmtM } from "./modes";
import type { NightBand, ShortTurnTrips } from "../street-lines/serviceBands";
import { Num, Row } from "./panelControls";
import { hhmm, parseHhmm } from "./serviceLines";
import {
  type Access,
  type Grade,
  type StopAccess,
  accessRules,
  gradeGap,
  gradeStep,
  lineAccess,
} from "./platformAccess";
import type { CatalogueTrain, Network, RailShortTurn, StationView, ServiceLine } from "./types";
import { withUnit } from "../../i18n/units";

/** The style of the service line panels' text and time fields. */
export const field = "rounded border border-slate-300 bg-slate-50 px-2 py-1";

const ACCESS_STYLE: Record<Access, string> = {
  level: "bg-emerald-100 text-emerald-900",
  step: "bg-sky-100 text-sky-900",
  aid: "bg-amber-100 text-amber-900",
  clash: "bg-red-100 text-red-900",
};

/** Purpose: "+20 mm" / "−150 mm" (a signed step: positive is up into the train). */
const signedMm = (mm: number) =>
  withUnit(`${mm > 0 ? "+" : mm < 0 ? "−" : "±"}${Math.abs(Math.round(mm))}`, "mm");

const ACCESS_FILL: Record<Access, string> = {
  level: "#047857",
  step: "#0369a1",
  aid: "#b45309",
  clash: "#b91c1c",
};

/**
 * Purpose: the platform access check of a line (TSI PRM step and gap, platform length), against the limits in
 * Project preferences. Stops that board the same way share one cross-section of platform and train, with the
 * step and the gap measured on it and checked against their limits. A train without a floor height in the
 * catalogue is drawn at the mode's default floor height, marked as assumed.
 */
export function PlatformAccess({
  doc,
  line,
  train,
  name,
  designValues,
  built,
  show,
}: {
  doc: Network;
  line: ServiceLine;
  train: CatalogueTrain;
  /** The train type's name, for a line of several types. */
  name: string | null;
  designValues: Readonly<Record<string, number>> | null;
  built: readonly StationView[];
  show: (station: number) => void;
}) {
  const { t } = useI18n();
  const stops = lineAccess(doc, line, train, (m) => accessRules(designValues, m), built);
  if (stops.length === 0) return null;
  // Stops with the same platform, floor and gap look the same: one drawing for each such group.
  const groups = new Map<string, StopAccess[]>();
  for (const s of stops) {
    const k = `${s.platform_height_mm}|${s.floor_height_mm}|${s.horizontal_mm}|${JSON.stringify(s.rules)}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return (
    <div className="flex flex-col gap-2" data-testid="platform-access">
      <p className="text-xs font-semibold text-slate-700">
        {t("rail.access.title")}
        {name ? ` · ${name}` : ""}
      </p>
      {[...groups.values()].map((g) => {
        const s = g[0]!;
        return (
          <div key={s.station} className="rounded border border-slate-200 p-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded px-1.5 py-0.5 font-semibold ${ACCESS_STYLE[s.access]}`}>
                {t(`rail.access.${s.access}`)}
              </span>
              {g.map((x) => (
                <button
                  key={x.station}
                  type="button"
                  onClick={() => show(x.station)}
                  className="rounded px-0.5 text-slate-800 underline decoration-slate-300 hover:bg-slate-100"
                >
                  {x.name}
                </button>
              ))}
            </div>
            <CrossSection stop={s} />
            <Measure
              label={t("rail.access.stepLabel")}
              value={signedMm(s.vertical_mm)}
              grade={gradeStep(s.vertical_mm, s.rules)}
              limit={t("rail.access.limits", {
                level: `±${s.rules.level_gap_vertical_mm}`,
                step: `+${s.rules.step_above_platform_mm} / −${s.rules.step_below_platform_mm}`,
              })}
            />
            {s.horizontal_mm !== null && (
              <Measure
                label={t("rail.access.gapLabel")}
                value={withUnit(Math.round(s.horizontal_mm), "mm")}
                grade={gradeGap(s.horizontal_mm, s.rules)}
                limit={t("rail.access.limits", {
                  level: `${s.rules.level_gap_horizontal_mm}`,
                  step: `${s.rules.step_gap_horizontal_mm}`,
                })}
              />
            )}
            {s.floor_assumed && (
              <p className="mt-1 text-amber-800" data-testid="floor-assumed">
                ⚠ {t("rail.access.floorAssumedShort", { value: s.floor_height_mm })}
              </p>
            )}
            {g
              .filter((x) => x.platform_length_m < x.needed_length_m)
              .map((x) => (
                <p key={x.station} className="mt-1 text-red-800">
                  ✗{" "}
                  {t("rail.access.shortAt", {
                    name: x.name,
                    platform: fmtM(x.platform_length_m),
                    needed: fmtM(x.needed_length_m),
                  })}
                </p>
              ))}
          </div>
        );
      })}
    </div>
  );
}

const GRADE_MARK: Record<Grade, [string, string]> = {
  level: ["✓", "text-emerald-700"],
  step: ["✓", "text-sky-700"],
  over: ["✗", "text-red-700"],
};
const GRADE_HEX: Record<Grade, string> = { level: "#047857", step: "#0369a1", over: "#b91c1c" };

/** Purpose: one measure, whether it meets the level-access or the step limit (or neither), and the limits. */
function Measure({
  label,
  value,
  grade,
  limit,
}: {
  label: string;
  value: string;
  grade: Grade;
  limit: string;
}) {
  const { t } = useI18n();
  const [mark, colour] = GRADE_MARK[grade];
  return (
    <div className="mt-1 grid grid-cols-[3rem_4.5rem_1fr] items-baseline gap-x-1.5">
      <span className="text-slate-600">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
      <span className={colour}>
        <span className="font-bold">{mark}</span> {grade === "over" ? limit : t(`rail.access.${grade}`)}
      </span>
    </div>
  );
}

/**
 * Purpose: a true-to-scale cross-section at the door: the rail, the platform at its height, the train's floor at
 * its height and the gap between the platform edge and the train, with the platform height, the floor height,
 * the step and the gap labelled.
 */
function CrossSection({ stop: s }: { stop: StopAccess }) {
  const { t } = useI18n();
  const W = 320;
  const mm = 90 / 1400; // px per mm, heights true to scale
  const body = 44; // drawn height of the car body above its floor, px
  const H = Math.round(body + 16 + Math.max(s.platform_height_mm, s.floor_height_mm, 400) * mm + 20);
  const base = H - 14; // rail top
  const y = (h: number) => base - Math.max(0, h) * mm;
  const edge = 120; // platform edge, px
  const gapMm = s.horizontal_mm ?? 0;
  const gapPx = Math.max(0, Math.min(70, gapMm * 0.2)); // 5 mm per px, clamped
  const left = edge + (gapMm < 0 ? gapMm * 0.2 : gapPx); // the train's side
  const pTop = y(s.platform_height_mm);
  const fTop = y(s.floor_height_mm);
  const fill = ACCESS_FILL[s.access];
  const gapColour = GRADE_HEX[gradeGap(gapMm, s.rules)];
  const stepColour = GRADE_HEX[gradeStep(s.vertical_mm, s.rules)];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-1.5 h-auto w-full max-w-80"
      role="img"
      aria-label={t("rail.access.detail", {
        vertical: signedMm(s.vertical_mm),
        platform: s.platform_height_mm,
        gap: withUnit(Math.round(gapMm), "mm"),
      })}
    >
      {/* ground and rail */}
      <line x1={0} y1={base + 6} x2={W} y2={base + 6} stroke="#94a3b8" />
      <rect x={left + 30} y={base} width={10} height={6} fill="var(--diagram-muted, #475569)" />
      <rect x={W - 40} y={base} width={10} height={6} fill="var(--diagram-muted, #475569)" />
      {/* platform */}
      <rect
        x={0}
        y={pTop}
        width={edge}
        height={base + 6 - pTop}
        fill="var(--diagram-ground, #e2e8f0)"
        stroke="#94a3b8"
      />
      <text x={6} y={Math.min(base, pTop + 13)} fontSize={10} fill="var(--diagram-muted-strong, #334155)">
        {t("rail.access.platformMm", { value: s.platform_height_mm })}
      </text>
      {/* train: floor, door opening and body */}
      <rect x={left} y={fTop - body} width={W - left} height={body} fill={fill} opacity={0.12} />
      <line x1={left} y1={fTop - body} x2={left} y2={fTop} stroke={fill} strokeWidth={2} />
      <line x1={left} y1={fTop} x2={W} y2={fTop} stroke={fill} strokeWidth={3} />
      <rect
        x={left + 24}
        y={fTop}
        width={W - left - 48}
        height={Math.max(0, base - fTop - 2)}
        fill="var(--diagram-rule, #cbd5e1)"
        opacity={0.5}
      />
      <text
        x={W - 6}
        y={fTop - body + 14}
        fontSize={10}
        fill="var(--diagram-muted-strong, #334155)"
        textAnchor="end"
      >
        {t("rail.access.floorMm", { value: s.floor_height_mm })}
        {s.floor_assumed ? " ⚠" : ""}
      </text>
      {/* gap */}
      {s.horizontal_mm !== null && (
        <g stroke={gapColour} fill={gapColour}>
          <line x1={edge} y1={pTop - 16} x2={edge} y2={pTop - 4} />
          <line x1={left} y1={pTop - 16} x2={left} y2={pTop - 4} />
          <line x1={Math.min(edge, left)} y1={pTop - 10} x2={Math.max(edge, left)} y2={pTop - 10} />
          <text x={edge - 4} y={pTop - 20} fontSize={10} stroke="none" textAnchor="end">
            {t("rail.access.gapLabel")} {Math.round(gapMm)} mm
          </text>
        </g>
      )}
      {/* step */}
      <g stroke={stepColour} fill={stepColour}>
        <line x1={left + 14} y1={pTop} x2={left + 14} y2={fTop} strokeDasharray="3 2" />
        <line x1={edge - 6} y1={pTop} x2={left + 18} y2={pTop} strokeDasharray="3 2" />
        <text
          x={left + 20}
          y={Math.abs(fTop - pTop) < 14 ? Math.max(pTop, fTop) + 13 : (pTop + fTop) / 2 + 4}
          fontSize={10}
          stroke="none"
        >
          {t("rail.access.stepLabel")} {signedMm(s.vertical_mm)}
        </text>
      </g>
    </svg>
  );
}

/** A new service band: 23:00 to 05:00, every 30 min (the night). */
const NEW_BAND: NightBand = { fromMin: 23 * 60, toMin: 5 * 60, headwayMin: 30 };

/**
 * Purpose: a rail line's service bands (the street lines' texts): each its hours and headway, with Add band and
 * Delete band. Side effects: none; changes go through `onBands`.
 */
export function RailBands({ bands, onBands }: { bands: NightBand[]; onBands: (b: NightBand[]) => void }) {
  const { t } = useI18n();
  const setBand = (i: number, patch: Partial<NightBand>) =>
    onBands(bands.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (
    <>
      <h4 className="mt-1 font-medium">{t("street.bands")}</h4>
      {bands.map((b, i) => (
        <fieldset key={i} className="flex flex-col gap-1 border-s-2 border-slate-200 ps-2">
          <Row label={t("street.bandFrom")}>
            <TimeInput
              label={t("street.bandFrom")}
              value={b.fromMin}
              onChange={(v) => setBand(i, { fromMin: v % (24 * 60) })}
            />
          </Row>
          <Row label={t("street.bandTo")}>
            <TimeInput
              label={t("street.bandTo")}
              value={b.toMin}
              onChange={(v) => setBand(i, { toMin: v % (24 * 60) })}
            />
          </Row>
          <Row label={t("street.bandHeadway")}>
            <Num
              label={t("street.bandHeadway")}
              unit="min"
              min={1}
              step={0.5}
              value={b.headwayMin}
              onChange={(v) => setBand(i, { headwayMin: v })}
            />
          </Row>
          <button
            type="button"
            className="self-end text-xs text-slate-500 hover:text-red-700"
            onClick={() => onBands(bands.filter((_, k) => k !== i))}
          >
            {t("street.deleteBand")}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="self-start rounded border border-slate-300 bg-white px-2 py-0.5"
        onClick={() => onBands([...bands, NEW_BAND])}
      >
        {t("street.addBand")}
      </button>
    </>
  );
}

/**
 * Purpose: a rail line's short turns (the street lines' texts): for each, the station its trips turn back at and
 * which trips do, with Add short turn and Delete short turn. Inputs: the short turns, the stations they can turn
 * at (id and name) and the change handler. Side effects: none; changes go through `onTurns`.
 */
export function RailShortTurns({
  turns,
  stops,
  onTurns,
}: {
  turns: RailShortTurn[];
  stops: { id: number; name: string }[];
  onTurns: (t: RailShortTurn[]) => void;
}) {
  const { t } = useI18n();
  const setTurn = (i: number, patch: Partial<RailShortTurn>) =>
    onTurns(turns.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const which = (x: ShortTurnTrips) => ("every" in x ? String(x.every) : "share" in x ? "share" : "window");
  return (
    <>
      <h4 className="mt-1 font-medium">{t("street.shortTurns")}</h4>
      <p className="text-xs text-slate-500">{t("rail.line.shortTurnsHint")}</p>
      {turns.map((x, i) => (
        <fieldset key={i} className="flex flex-col gap-1 border-s-2 border-slate-200 ps-2">
          <Row label={t("street.turnAt")}>
            <select
              aria-label={t("street.turnAt")}
              value={x.at}
              onChange={(e) => setTurn(i, { at: Number(e.target.value) })}
              className="max-w-40 rounded border border-slate-300 bg-slate-50 p-1"
            >
              {!stops.some((s) => s.id === x.at) && <option value={x.at}>{x.at}</option>}
              {stops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Row>
          <Row label={t("street.whichTrips")}>
            <select
              aria-label={t("street.whichTrips")}
              value={which(x.trips)}
              onChange={(e) => {
                const v = e.target.value;
                setTurn(i, {
                  trips:
                    v === "window"
                      ? { fromMin: 7 * 60, toMin: 9 * 60 }
                      : v === "share"
                        ? { share: 0.3 }
                        : { every: Number(v) as 2 | 3 | 4 },
                });
              }}
              className="rounded border border-slate-300 bg-slate-50 p-1"
            >
              {(["2", "3", "4"] as const).map((n) => (
                <option key={n} value={n}>
                  {t(`street.every${n}`)}
                </option>
              ))}
              <option value="share">{t("street.shareOfTrips")}</option>
              <option value="window">{t("street.extraInWindow")}</option>
            </select>
          </Row>
          {"share" in x.trips && (
            <Row label={t("street.share")}>
              <Num
                label={t("street.share")}
                unit="%"
                min={0}
                value={Math.round(x.trips.share * 1000) / 10}
                onChange={(v) => setTurn(i, { trips: { share: Math.min(100, Math.max(0, v)) / 100 } })}
              />
            </Row>
          )}
          {"fromMin" in x.trips && (
            <>
              <Row label={t("street.windowFrom")}>
                <TimeInput
                  label={t("street.windowFrom")}
                  value={x.trips.fromMin}
                  onChange={(v) => "fromMin" in x.trips && setTurn(i, { trips: { ...x.trips, fromMin: v } })}
                />
              </Row>
              <Row label={t("street.windowTo")}>
                <TimeInput
                  label={t("street.windowTo")}
                  value={x.trips.toMin}
                  onChange={(v) => "fromMin" in x.trips && setTurn(i, { trips: { ...x.trips, toMin: v } })}
                />
              </Row>
            </>
          )}
          <button
            type="button"
            className="self-end text-xs text-slate-500 hover:text-red-700"
            onClick={() => onTurns(turns.filter((_, k) => k !== i))}
          >
            {t("street.deleteShortTurn")}
          </button>
        </fieldset>
      ))}
      {stops.length > 0 && (
        <button
          type="button"
          className="self-start rounded border border-slate-300 bg-white px-2 py-0.5"
          onClick={() => onTurns([...turns, { at: stops[0]!.id, trips: { every: 2 } }])}
        >
          {t("street.addShortTurn")}
        </button>
      )}
    </>
  );
}

/** Purpose: an "HH:MM" field that keeps what is typed until it is a valid time. */
export function TimeInput({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      value={text ?? hhmm(value)}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseHhmm(e.target.value);
        if (v !== null) onChange(v);
      }}
      onBlur={() => setText(null)}
      className="w-20 rounded border border-slate-300 px-1 py-0.5 text-end"
    />
  );
}

/**
 * Purpose: a stop's own dwell, s, in the list of a line's stops: empty shows the line's dwell; clearing it
 * takes the stop's own dwell away.
 */
export function StopDwell({
  label,
  value,
  lineDwell,
  onChange,
}: {
  label: string;
  value: number | null;
  lineDwell: number;
  onChange: (v: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    const v = Number(text.replace(",", "."));
    onChange(text.trim() === "" || !Number.isFinite(v) || v < 0 ? null : v);
    setText(null);
  };
  return (
    <input
      aria-label={label}
      title={label}
      inputMode="numeric"
      placeholder={String(Math.round(lineDwell))}
      value={text ?? (value === null ? "" : String(value))}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      className={`w-12 rounded border px-1 text-end text-xs ${value === null ? "border-slate-200 text-slate-500" : "border-slate-400 font-medium"}`}
    />
  );
}
