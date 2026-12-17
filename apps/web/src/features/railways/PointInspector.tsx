import { useI18n } from "../../i18n/i18n";
import { update } from "./doc";
import { levelOpts, Row, Section, Segmented } from "./panelControls";
import type { RailPanelProps as Props } from "./railPanelTypes";
import type { Anchor, Level, Track } from "./types";

const numberInput = "w-20 rounded border border-slate-300 px-1 py-0.5 text-end";

/**
 * Purpose: the settings of one point of a track, shown alone in the panel while it is picked on the map: a corner
 * point's level, radius and transition, or a free end's level (its first or last point). Showing only these tells
 * the planner that the point picked is the one being edited (Homlo).
 * Inputs: the track, the panel's props (the selection names the point). Output: the panel section.
 */
export function PointInspector({ t, doc, sel, actions: a }: Props & { t: Track }) {
  const { t: tr } = useI18n();
  const set = (f: (x: Track) => Track) => a.setDoc(update(doc, "tracks", t.id, f));
  const back = (
    <button
      type="button"
      onClick={() => a.select({ id: t.id })}
      className="self-start rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
    >
      {tr("rail.backToTrack")}
    </button>
  );
  const name = t.name || tr("rail.trackN", { id: t.id });
  if (sel?.end) {
    const which = sel.end;
    const a0: Anchor | null = which === "start" ? t.start : t.end;
    if (!a0 || a0.type !== "free") return back;
    const lastLevel = t.points[t.points.length - 1]?.level ?? t.level;
    const level: Level = a0.level ?? (which === "start" ? t.level : lastLevel);
    return (
      <>
        {back}
        <Section title={`${name} · ${tr(which === "start" ? "rail.pointStart" : "rail.pointEnd")}`}>
          <div className="flex flex-col gap-2 rounded border border-amber-300 bg-amber-50 p-2">
            <Segmented
              label={tr("rail.pointLevel")}
              value={level}
              options={levelOpts(tr)}
              onChange={(l) =>
                set((x) => {
                  const e = which === "start" ? x.start : x.end;
                  if (!e || e.type !== "free") return x;
                  const moved = { ...e, level: l };
                  return which === "start" ? { ...x, start: moved } : { ...x, end: moved };
                })
              }
            />
          </div>
        </Section>
      </>
    );
  }
  const i = sel?.pi;
  const pi = i !== undefined ? t.points[i] : undefined;
  if (i === undefined || !pi) return back;
  const setPoint = (f: (q: Track["points"][number]) => Track["points"][number]) =>
    set((x) => ({ ...x, points: x.points.map((q, k) => (k === i ? f(q) : q)) }));
  return (
    <>
      {back}
      <Section title={`${name} · ${tr("rail.pointN", { n: i + 1 })}`}>
        <div className="flex flex-col gap-2 rounded border border-amber-300 bg-amber-50 p-2">
          <Segmented
            label={tr("rail.pointLevel")}
            value={pi.level ?? t.level}
            options={levelOpts(tr)}
            onChange={(level) => setPoint((q) => ({ ...q, level }))}
          />
          <Row label={tr("rail.radiusEmpty")}>
            <input
              type="number"
              aria-label={tr("rail.curveRadius")}
              value={pi.radius_m ?? ""}
              min={0}
              onChange={(e) => {
                const v = e.target.value === "" ? null : Math.max(1, Number(e.target.value));
                setPoint((q) => ({ ...q, radius_m: v }));
              }}
              className={numberInput}
            />
          </Row>
          <Row label={tr("rail.transitionEmpty")}>
            <input
              type="number"
              aria-label={tr("rail.transition")}
              value={pi.transition_m ?? ""}
              min={0}
              onChange={(e) => {
                const v = e.target.value === "" ? null : Math.max(0, Number(e.target.value));
                setPoint((q) => ({ ...q, transition_m: v }));
              }}
              className={numberInput}
            />
          </Row>
          <button
            type="button"
            className="rounded border border-red-300 px-2 py-1 text-red-700"
            onClick={() => {
              set((x) => ({ ...x, points: x.points.filter((_, k) => k !== i) }));
              a.select({ id: t.id });
            }}
          >
            {tr("rail.removePoint")}
          </button>
        </div>
      </Section>
    </>
  );
}
