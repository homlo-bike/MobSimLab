import { useI18n } from "../../i18n/i18n";
import { withUnit } from "../../i18n/units";
import type { MessageKey } from "../../i18n/messages";
import { Num, Row, Section, Segmented } from "./panelControls";
import { endCompass, endTurnDeg, stationEnds, withEnd } from "./stationShape";
import type { Station, StationShapeView } from "./types";

/** Purpose: a warning line under a setting: a sign and the words, so it is not told by colour alone. */
function Warn({ text }: { text: string }) {
  return (
    <p role="status" className="flex gap-1.5 text-xs font-semibold text-amber-800">
      <span aria-hidden="true">⚠</span>
      <span>{text}</span>
    </p>
  );
}

/**
 * Purpose: the station panel's Shape and Station ends sections: the curve radius and direction, and each
 * end parallel or tapered with its taper length; the same settings as the map grips, by keyboard too.
 * Inputs: the station, its built shape, and the setter of the station.
 */
export function StationShapeInspector({
  st,
  shape,
  set,
}: {
  st: Station;
  shape: StationShapeView;
  set: (f: (s: Station) => Station) => void;
}) {
  const { t } = useI18n();
  const r = st.curve_radius_m ?? null;
  const curved = !!r;
  const built = shape.curve_radius_m;
  const minR = Math.ceil(shape.min_radius_m + shape.inner_offset_m);
  const tight = shape.platform_radius_m !== null && shape.platform_radius_m < shape.platform_min_radius_m;
  const ends = stationEnds(st);
  const round = (x: number) => Math.round(x);
  return (
    <>
      <Section title={t("rail.shape")}>
        <Row label={t("rail.curveRadius")}>
          <Num
            label={t("rail.curveRadius")}
            unit="m"
            min={minR}
            blankZero={t("rail.straight")}
            value={curved ? Math.abs(built ?? r) : 0}
            onChange={(v) =>
              set((s) => {
                // 0 or an empty field is straight.
                if (v === 0) return { ...s, curve_radius_m: undefined };
                return { ...s, curve_radius_m: (Math.sign(s.curve_radius_m ?? 1) || 1) * Math.max(minR, v) };
              })
            }
          />
        </Row>
        <Row label={t("rail.curveDirection")}>
          <span
            className={curved ? "" : "pointer-events-none opacity-50"}
            aria-disabled={!curved || undefined}
          >
            <Segmented
              label={t("rail.curveDirection")}
              value={r !== null && r < 0 ? "right" : "left"}
              options={[
                { id: "left", label: t("rail.curveLeft") },
                { id: "right", label: t("rail.curveRight") },
              ]}
              onChange={(d) =>
                set((s) =>
                  s.curve_radius_m
                    ? { ...s, curve_radius_m: Math.abs(s.curve_radius_m) * (d === "left" ? 1 : -1) }
                    : s,
                )
              }
            />
          </span>
        </Row>
        <button
          type="button"
          className="btn self-end"
          disabled={!curved}
          onClick={() => set((s) => ({ ...s, curve_radius_m: undefined }))}
        >
          {t("rail.straighten")}
        </button>
        {tight && shape.platform_radius_m !== null && (
          <Warn
            text={t("rail.curveWarn", {
              radius: round(shape.platform_radius_m),
              min: round(shape.platform_min_radius_m),
            })}
          />
        )}
      </Section>
      {shape.can_taper && (
        <Section title={t("rail.stationEnds")}>
          {([0, 1] as const).map((e) => {
            const name = t(`rail.end.${endCompass(st.rotation_deg, e, endTurnDeg(shape, e))}` as MessageKey);
            const built = shape.ends[e];
            const taper = !!ends[e].taper;
            const radius = built?.radius_m ?? null;
            const warn = taper && radius !== null && radius < shape.recommended_radius_m - 0.5;
            return (
              <div key={e} className="flex flex-col gap-2 rounded border border-slate-200 p-2">
                <span className="text-sm font-semibold">{name}</span>
                <Segmented
                  label={name}
                  value={taper ? "taper" : "parallel"}
                  options={[
                    { id: "parallel", label: t("rail.endParallel") },
                    { id: "taper", label: t("rail.endTapered") },
                  ]}
                  onChange={(v) => set((s) => withEnd(s, e, { taper: v === "taper" }))}
                />
                {taper && (
                  <Row label={t("rail.taperLength")}>
                    <span className="flex items-center gap-1">
                      <button
                        type="button"
                        className="btn"
                        aria-pressed={ends[e].taper_length_m == null}
                        onClick={() => set((s) => withEnd(s, e, { taper_length_m: null }))}
                      >
                        {t("rail.taperAuto")}
                      </button>
                      <Num
                        label={`${name}: ${t("rail.taperLength")}`}
                        unit="m"
                        value={built?.past_platform_m ?? shape.taper_auto_m}
                        onChange={(v) => set((s) => withEnd(s, e, { taper: true, taper_length_m: v }))}
                      />
                    </span>
                  </Row>
                )}
                {warn && radius !== null && (
                  <Warn
                    text={t("rail.taperWarn", {
                      radius: round(radius),
                      min: round(shape.recommended_radius_m),
                    })}
                  />
                )}
              </div>
            );
          })}
        </Section>
      )}
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 rounded bg-slate-50 px-2 py-1.5 text-xs">
        <dt>{t("rail.usablePlatform")}</dt>
        <dd className="text-end font-semibold tabular-nums">
          {withUnit(round(shape.usable_platform_m), "m")}
        </dd>
        <dt>{t("rail.tightestRadius")}</dt>
        <dd className="text-end font-semibold tabular-nums">
          {shape.platform_radius_m === null ? "—" : withUnit(round(shape.platform_radius_m), "m")}
        </dd>
        <dt>{t("rail.doorGap")}</dt>
        <dd className="text-end font-semibold tabular-nums">
          {shape.platform_radius_m === null ? "—" : withUnit(round(shape.door_gap_mm), "mm")}
        </dd>
      </dl>
    </>
  );
}
