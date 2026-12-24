import { type Translate, hasMessage, useI18n } from "../../i18n/i18n";
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import { platformCounts } from "./doc";
import { POWER, RAIL_MODES } from "./modes";
import { field, input, levelOpts, Num, Row, Section, Segmented } from "./panelControls";
import type { RailPanelProps as Props } from "./railPanelTypes";
import type { Power, RailMode, TrackUse } from "./types";

/** Purpose: the railway panel's mode for new elements, with its design values. */
export function RailModeForNew(props: Props) {
  const { t } = useI18n();
  // Only the railway systems the project plans to use (Project preferences), and the one chosen now.
  const planned = usePlannedModes();
  const { doc, view, actions: a } = props;
  const p = view.params;
  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-slate-600">{t("rail.modeForNew")}</span>
        <select value={doc.mode} onChange={(e) => a.setMode(e.target.value as RailMode)} className={field}>
          {offeredModes(RAIL_MODES, (m) => m.id, planned, doc.mode).map((m) => (
            <option key={m.id} value={m.id}>
              {t(m.label)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-slate-600">
        {t("rail.params", {
          gauge: p.gauge_mm,
          centres: p.track_centre_m,
          minRadius: p.min_radius_m,
          radius: p.recommended_radius_m,
          gradient: p.max_gradient_permille,
          speed: p.design_speed_kmh,
          platform: p.platform_length_m,
          height: p.platform_height_mm,
          power: electrification(t, String(p.electrification)),
        })}
      </p>
    </>
  );
}

/** Purpose: the settings of the next station placed: its level and platforms. */
export function NewStationSettings(props: Props) {
  const { t } = useI18n();
  const { actions: a } = props;
  return (
    <Section title={t("rail.newStation")}>
      <Segmented
        label={t("rail.stationLevel")}
        value={props.stationOpts.level}
        options={levelOpts(t)}
        onChange={(level) => a.setStationOpts({ ...props.stationOpts, level })}
      />
      <Row label={t("rail.sidePlatforms")}>
        <Num
          label={t("rail.sidePlatforms")}
          unit=""
          // A station needs a platform: without an island, at least one side platform.
          min={props.stationOpts.islands > 0 ? 0 : 1}
          value={props.stationOpts.sides}
          onChange={(sides) =>
            a.setStationOpts({
              ...props.stationOpts,
              ...platformCounts(sides, props.stationOpts.islands),
            })
          }
        />
      </Row>
      <Row label={t("rail.islandPlatforms")}>
        <Num
          label={t("rail.islandPlatforms")}
          unit=""
          value={props.stationOpts.islands}
          onChange={(islands) =>
            // Taking the last island away leaves a side platform, never 0 + 0.
            a.setStationOpts({
              ...props.stationOpts,
              ...platformCounts(props.stationOpts.sides, islands),
            })
          }
        />
      </Row>
    </Section>
  );
}

/** Purpose: the settings of the next track drawn, or of the one being drawn, with Finish and Cancel. */
export function NewTrackSettings(props: Props) {
  const { t } = useI18n();
  const { draft, actions: a } = props;
  return (
    <Section title={draft ? t("rail.drawingTrack") : t("rail.newTrack")}>
      <Segmented<1 | 2>
        label={t("rail.tracks")}
        value={props.trackOpts.tracks}
        options={[
          { id: 1, label: t("rail.single") },
          { id: 2, label: t("rail.double") },
        ]}
        onChange={(tracks) => a.setTrackOpts({ ...props.trackOpts, tracks })}
      />
      <Segmented
        label={t("rail.level")}
        value={props.trackOpts.level}
        options={levelOpts(t)}
        onChange={(level) => a.setTrackOpts({ ...props.trackOpts, level })}
      />
      <Row label={t("rail.electrification")}>
        <select
          value={props.trackOpts.power}
          onChange={(e) => a.setTrackOpts({ ...props.trackOpts, power: e.target.value as Power })}
          className={input}
        >
          {POWER.map((o) => (
            <option key={o.id} value={o.id}>
              {t(o.label)}
            </option>
          ))}
        </select>
      </Row>
      <Segmented<TrackUse>
        label={t("rail.use")}
        value={props.trackOpts.use}
        options={[
          { id: "running", label: t("rail.running") },
          { id: "storage", label: t("rail.storage") },
        ]}
        onChange={(use) => a.setTrackOpts({ ...props.trackOpts, use })}
      />
      {draft && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={a.finishDraft}
            className="flex-1 rounded bg-emerald-800 px-2 py-1 text-white"
          >
            {t("rail.finish")}
          </button>
          <button
            type="button"
            onClick={a.cancelDraft}
            className="flex-1 rounded border border-slate-300 px-2 py-1"
          >
            {t("rail.cancel")}
          </button>
        </div>
      )}
    </Section>
  );
}

/** Purpose: the settings of the next turnout or crossover placed: its element, and a double junction or scissors. */
export function NewSwitchSettings(props: Props) {
  const { t } = useI18n();
  const { view, tool, actions: a } = props;
  const p = view.params;
  return (
    <Section title={tool === "turnout" ? t("rail.newTurnout") : t("rail.newCrossover")}>
      <Row label={t("rail.element")}>
        <select
          value={props.switchOpts.element ?? p.default_turnout}
          onChange={(e) => a.setSwitchOpts({ ...props.switchOpts, element: e.target.value })}
          className={input}
        >
          {view.turnouts.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </Row>
      {tool === "turnout" ? (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={props.switchOpts.junction}
            onChange={(e) => a.setSwitchOpts({ ...props.switchOpts, junction: e.target.checked })}
          />
          {t("rail.doubleJunction")}
        </label>
      ) : (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={props.switchOpts.scissors}
            onChange={(e) => a.setSwitchOpts({ ...props.switchOpts, scissors: e.target.checked })}
          />
          {t("rail.scissors")}
        </label>
      )}
    </Section>
  );
}

/** Purpose: the electrification of a mode in words ("overhead", "third rail"), else the engine's id. */
function electrification(t: Translate, id: string): string {
  const key = `rail.power.${id}`;
  return hasMessage(key) ? t(key).toLowerCase() : id.replace("_", " ");
}
