/**
 * Signal corridors in the GIS tab (#282): the list of the project's corridors, and the panel of one with its
 * settings (whose green wave, how fast, which direction counts more, whether road runs use it), its plan
 * (common cycle, each junction's greens and offset, the bands each way) and its time-space diagram.
 */
import { useMemo } from "react";
import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import type { PreferencesDoc } from "../../workspace/preferences";
import type { SavedStreetLine } from "../street-lines/saved";
import { central } from "../road-sim/params";
import { planOf, waveLine } from "./compute";
import { CorridorDiagram, type DiagramRow } from "./CorridorDiagram";
import type { CorridorPlan } from "./plan";
import type { SignalCorridor } from "./types";

type Line = Pick<SavedStreetLine, "id" | "name" | "view" | "timing">;

/** Purpose: the diagram rows of a plan: each junction's corridor street green from its offset. */
export function planRows(c: SignalCorridor, plan: CorridorPlan, unnamed: string): DiagramRow[] {
  return plan.junctions.map((j, i) => ({
    name: c.junctions[i]?.name || unnamed,
    at_m: plan.at_m[i]!,
    greens: [[j.offset_s, j.offset_s + j.main_green_s]],
  }));
}

/** Purpose: the list of the project's corridors, each opening its panel. */
export function CorridorList({
  corridors,
  open,
  onOpen,
}: {
  corridors: readonly SignalCorridor[];
  open: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <section aria-label={t("corridor.listTitle", { count: corridors.length })}>
      <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
        {t("corridor.listTitle", { count: corridors.length })}
      </h3>
      {corridors.length === 0 ? (
        <p className="mt-1 text-sm text-slate-600">{t("corridor.listEmpty")}</p>
      ) : (
        <ul className="mt-1 flex flex-col">
          {corridors.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onOpen(c.id)}
                aria-current={open === c.id ? "true" : undefined}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-start hover:bg-slate-100 aria-[current=true]:bg-amber-50"
              >
                <span className="bidi-name min-w-0 flex-1 truncate font-medium">{c.name}</span>
                <span className="shrink-0 text-xs text-slate-500">
                  {t("corridor.lights", { count: c.junctions.length })}
                  {c.on ? ` · ${t("corridor.inRuns")}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Purpose: one corridor's panel: its settings, its plan worked out from them, and its diagram.
 * Inputs: the corridor; the project's street lines (for a wave timed for a line) and values; whether it may be
 * changed. Outputs: `onChange` with the changed corridor, `onDelete`, `onClose`.
 */
export function CorridorForm({
  corridor: c,
  lines,
  prefs,
  editable,
  onChange,
  onDelete,
  onClose,
}: {
  corridor: SignalCorridor;
  lines: readonly Line[];
  prefs: PreferencesDoc["values"] | undefined;
  editable: boolean;
  onChange: (c: SignalCorridor) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const plan = useMemo(() => planOf(c, lines as SavedStreetLine[], prefs), [c, lines, prefs]);
  const unnamed = t("setup.junction.unnamed");
  const first = c.junctions[0]?.name || unnamed;
  const last = c.junctions.at(-1)?.name || unnamed;
  const typicalSpeed = central("road.green_wave_speed_kmh", "*", prefs);
  const line = c.wave === "line" ? waveLine(c, lines as SavedStreetLine[]) : undefined;
  const move = (i: number, by: -1 | 1) => {
    const js = [...c.junctions];
    const [x] = js.splice(i, 1);
    js.splice(i + by, 0, x!);
    onChange({ ...c, junctions: js });
  };
  const missing = c.junctions.filter((j) => !j.approaches.length).length;
  return (
    <section aria-label={c.name} className="flex flex-col gap-3.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="bidi-name truncate text-base font-semibold">{c.name}</h3>
          <p className="text-xs text-slate-500">{t("corridor.title")}</p>
        </div>
        <button
          type="button"
          className="icon-btn -mt-2 -me-2"
          aria-label={t("setup.close")}
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="caps">{t("corridor.name")}</span>
        <input
          className="input min-h-11"
          value={c.name}
          maxLength={200}
          disabled={!editable}
          onChange={(e) => onChange({ ...c, name: e.target.value })}
        />
      </label>
      <div className="flex flex-col gap-1">
        <span className="caps">{t("corridor.junctions")}</span>
        <ol className="flex flex-col">
          {c.junctions.map((j, i) => (
            <li key={j.nodes.join("-")} className="flex min-h-11 items-center gap-1.5 text-sm">
              <span className="w-5 shrink-0 text-end text-xs text-slate-500 tabular-nums">{i + 1}</span>
              <bdi className="min-w-0 flex-1 truncate">{j.name || unnamed}</bdi>
              {editable && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={i === 0}
                    aria-label={t("corridor.up", { name: j.name || unnamed })}
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={i === c.junctions.length - 1}
                    aria-label={t("corridor.down", { name: j.name || unnamed })}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={c.junctions.length <= 2}
                    aria-label={t("corridor.remove", { name: j.name || unnamed })}
                    onClick={() => onChange({ ...c, junctions: c.junctions.filter((_, k) => k !== i) })}
                  >
                    ✕
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
        {missing > 0 && <p className="text-xs text-amber-800">{t("corridor.zoomIn", { count: missing })}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="caps">{t("corridor.wave")}</span>
        <div
          role="group"
          aria-label={t("corridor.wave")}
          className="seg [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:py-1 [&>button]:leading-tight [&>button]:whitespace-normal"
        >
          <button
            type="button"
            aria-pressed={c.wave === "cars"}
            disabled={!editable}
            onClick={() => onChange({ ...c, wave: "cars" })}
          >
            {t("corridor.wave.cars")}
          </button>
          <button
            type="button"
            aria-pressed={c.wave === "line"}
            disabled={!editable || lines.length === 0}
            onClick={() => onChange({ ...c, wave: "line", line: c.line ?? lines[0]?.id ?? lines[0]?.name })}
          >
            {t("corridor.wave.line")}
          </button>
        </div>
        {c.wave === "line" && (
          <label className="flex items-center gap-1.5 text-sm">
            <span className="min-w-0 flex-1">{t("corridor.line")}</span>
            <select
              className="input min-h-11 max-w-[60%]"
              disabled={!editable}
              value={line ? (line.id ?? line.name) : ""}
              onChange={(e) => onChange({ ...c, line: e.target.value })}
            >
              {!line && <option value="">{t("corridor.lineGone")}</option>}
              {lines.map((l) => (
                <option key={l.id ?? l.name} value={l.id ?? l.name}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex items-center gap-1.5 text-sm">
          <span className="min-w-0 flex-1">
            {c.wave === "line" ? t("corridor.speedElsewhere") : t("corridor.speed")}
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={10}
            max={90}
            step={5}
            disabled={!editable}
            className="input min-h-11 w-24 tabular-nums"
            placeholder={String(typicalSpeed)}
            value={c.speed_kmh ?? ""}
            onChange={(e) => {
              const n = Number(e.target.value);
              const { speed_kmh: _drop, ...rest } = c;
              void _drop;
              onChange(
                e.target.value === "" || !Number.isFinite(n)
                  ? rest
                  : { ...rest, speed_kmh: Math.min(90, Math.max(10, n)) },
              );
            }}
          />
          <span className="shrink-0 text-xs text-slate-500">km/h</span>
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="caps">{t("corridor.weight")}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={10}
          disabled={!editable}
          value={Math.round(c.weight_a * 100)}
          onChange={(e) => onChange({ ...c, weight_a: Number(e.target.value) / 100 })}
        />
        <span className="text-xs text-slate-600">
          {t("corridor.weightText", {
            a: Math.round(c.weight_a * 100),
            b: 100 - Math.round(c.weight_a * 100),
            last,
            first,
          })}
        </span>
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          disabled={!editable}
          checked={c.on}
          onChange={(e) => onChange({ ...c, on: e.target.checked })}
        />
        {t("corridor.on")}
      </label>
      {plan ? (
        <PlanView corridor={c} plan={plan} first={first} last={last} unnamed={unnamed} />
      ) : (
        <p className="text-sm text-slate-600">{t("corridor.tooFew")}</p>
      )}
      <p className="text-xs text-slate-500">{t("corridor.note")}</p>
      {editable && (
        <button type="button" className="btn min-h-11 self-start" onClick={onDelete}>
          {t("corridor.delete")}
        </button>
      )}
    </section>
  );
}

/** Purpose: a plan as text, table and diagram. */
function PlanView({
  corridor: c,
  plan,
  first,
  last,
  unnamed,
}: {
  corridor: SignalCorridor;
  plan: CorridorPlan;
  first: string;
  last: string;
  unnamed: string;
}) {
  const { t } = useI18n();
  const s = (x: number) => withUnit(String(Math.round(x)), "s");
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        {t("corridor.cycle", { cycle: s(plan.cycle_s) })}
        <span className="block text-xs text-slate-600">
          {t("corridor.bands", { a: s(plan.band_a_s), b: s(plan.band_b_s), last, first })}
        </span>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-slate-500">
              <th scope="col" className="px-1.5 py-1 text-start font-medium">
                {t("corridor.col.junction")}
              </th>
              <th scope="col" className="px-1.5 py-1 text-end font-medium">
                {t("corridor.col.own")}
              </th>
              <th scope="col" className="px-1.5 py-1 text-end font-medium">
                {t("corridor.col.main")}
              </th>
              <th scope="col" className="px-1.5 py-1 text-end font-medium">
                {t("corridor.col.cross")}
              </th>
              <th scope="col" className="px-1.5 py-1 text-end font-medium">
                {t("corridor.col.offset")}
              </th>
            </tr>
          </thead>
          <tbody>
            {plan.junctions.map((j, i) => (
              <tr key={i} className="border-t border-slate-100">
                <th scope="row" className="px-1.5 py-1 text-start font-normal">
                  <bdi>{c.junctions[i]?.name || unnamed}</bdi>
                </th>
                <td className="px-1.5 py-1 text-end tabular-nums">{s(j.own_cycle_s)}</td>
                <td className="px-1.5 py-1 text-end tabular-nums">{s(j.main_green_s)}</td>
                <td className="px-1.5 py-1 text-end tabular-nums">{s(j.cross_green_s)}</td>
                <td className="px-1.5 py-1 text-end tabular-nums">{s(j.offset_s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CorridorDiagram
        title={t("corridor.diagram", { name: c.name })}
        cycle_s={plan.cycle_s}
        rows={planRows(c, plan, unnamed)}
        from_s={0}
        span_s={3 * plan.cycle_s}
        bandA={{ start_s: plan.runs.a[0], width_s: plan.runs.a[1], travel_s: plan.travel_a_s }}
        bandB={{ start_s: plan.runs.b[0], width_s: plan.runs.b[1], travel_s: plan.travel_b_s }}
        tickLabel={(x) => withUnit(String(Math.round(x)), "s")}
      />
    </div>
  );
}
