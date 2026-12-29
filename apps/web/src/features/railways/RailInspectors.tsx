import { AcceptFindings } from "./AcceptFindings";
import { useState } from "react";
import { cleanFeatures, STATION_FEATURES, SymbolPicker } from "../stations/features";
import { useEngineText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import type { MessageKey } from "../../i18n/messages";
import { ruleRange } from "../../workspace/preferences";
import { platformCounts, update, updateSignal } from "./doc";
import { fmtM } from "./modes";
import {
  field,
  input,
  levelOpts,
  ModeRow,
  Notes,
  Num,
  Remove,
  Row,
  Section,
  Segmented,
} from "./panelControls";
import type { RailPanelProps as Props } from "./railPanelTypes";
import { StationShapeInspector } from "./StationShapeInspector";
import { ALIGN_NEAR_M, bearingOf, rotationAlongTrack, rotationOf } from "./stationAlign";
import type { Network, Signal, SignalKind, Station, Switch } from "./types";

const SIGNAL_KINDS: { id: SignalKind; label: MessageKey }[] = [
  { id: "main", label: "rail.signal.main" },
  { id: "block", label: "rail.signal.block" },
  { id: "shunting", label: "rail.signal.shunting" },
  { id: "distant", label: "rail.signal.distant" },
  { id: "speed", label: "rail.signal.speed" },
  { id: "speed_warning", label: "rail.signal.speed_warning" },
];

/** Purpose: inspector of one signal: kind, name, direction it governs, delete. */
export function SignalInspector({ sg, doc, view, actions: a }: Props & { sg: Signal }) {
  const { t } = useI18n();
  const set = (f: (x: Signal) => Signal) => a.setDoc(updateSignal(doc, sg.id, f, view.signals));
  const sv = view.signals.find((x) => x.id === sg.id);
  const notes = view.issues.filter((i) => i.ref_id === sg.id);
  const issueText = useEngineText();
  const where =
    sg.at.type === "track"
      ? t("rail.signalOnTrack", { track: sg.at.track, at: fmtM(sg.at.s) })
      : sg.at.type === "station"
        ? t("rail.signalOnStation")
        : t("rail.signalOnSwitch");
  return (
    <Section title={sg.name || t(SIGNAL_KINDS.find((k) => k.id === sg.kind)!.label)}>
      <p className="text-xs text-slate-600">
        {where}
        {sv && !sv.lineside ? ` · ${t("rail.blockMarker")}` : ""}
        {!sv ? ` · ${t("rail.notOnTrack")}` : ""}
        {sv?.auto ? ` · ${t("rail.generated")}` : ` · ${t("rail.yours")}`}
      </p>
      {notes.map((i, k) => (
        <p
          key={k}
          className={`text-xs ${i.severity === "error" ? "text-red-700" : i.severity === "warning" ? "text-amber-700" : "text-slate-600"}`}
        >
          {issueText(i)}
        </p>
      ))}
      <Row label={t("rail.kind")}>
        <select
          value={sg.kind}
          onChange={(e) => set((x) => ({ ...x, kind: e.target.value as SignalKind }))}
          className={input}
        >
          {SIGNAL_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {t(k.label)}
            </option>
          ))}
        </select>
      </Row>
      {(sg.kind === "speed" || sg.kind === "speed_warning") && (
        <Row label={t("rail.speedKmh")}>
          <input
            aria-label={t("rail.signalSpeed")}
            type="number"
            min={5}
            step={5}
            value={sg.speed_kmh ?? ""}
            onChange={(e) =>
              set((x) => ({ ...x, speed_kmh: e.target.value ? Number(e.target.value) : null }))
            }
            className={input}
          />
        </Row>
      )}
      <Row label={t("rail.name")}>
        <input
          aria-label={t("rail.signalName")}
          value={sg.name}
          onChange={(e) => set((x) => ({ ...x, name: e.target.value }))}
          className={input}
        />
      </Row>
      <button
        type="button"
        className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
        onClick={() => set((x) => ({ ...x, facing: x.facing === 1 ? -1 : 1 }))}
      >
        {t("rail.turnRound")}
      </button>
      <Remove what={t("rail.deleteSignal")} onClick={() => a.remove(sg.id)} />
    </Section>
  );
}

/** The stops and stations that share a station's name as one interchange, and the button that separates it (O54). */
function NamePartners({ id, actions: a }: { id: number; actions: Props["actions"] }) {
  const { t } = useI18n();
  const partners = a.namePartners(id);
  if (partners.length === 0) return null;
  const others = partners.map((p) => `${p.name} (${fmtM(p.distanceM)})`).join(", ");
  return (
    <div className="flex items-start gap-2 text-xs text-slate-600">
      <p className="flex-1">{t("rail.station.sharesName", { others })}</p>
      <button
        type="button"
        className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
        onClick={() => a.separateStation(id)}
      >
        {t("rail.station.separate")}
      </button>
    </div>
  );
}

/** Purpose: the Align to track button, and why it did nothing when no track is near. */
function AlignToTrack({ onAlign }: { onAlign: () => boolean }) {
  const { t } = useI18n();
  const [none, setNone] = useState(false);
  return (
    <div>
      <button
        type="button"
        className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
        onClick={() => setNone(!onAlign())}
      >
        {t("rail.alignToTrack")}
      </button>
      {none && (
        <p role="status" className="text-xs text-slate-600">
          {t("rail.alignToTrack.none", { m: ALIGN_NEAR_M })}
        </p>
      )}
    </div>
  );
}

export function StationInspector({ st, doc, view, actions: a }: Props & { st: Station }) {
  const { t, tn } = useI18n();
  const sv = view.stations.find((s) => s.id === st.id);
  const set = (f: (s: Station) => Station) => a.setDoc(update(doc, "stations", st.id, f));
  return (
    <Section title={t("rail.station")}>
      <input
        aria-label={t("rail.stationName")}
        value={st.name}
        onChange={(e) => set((s) => ({ ...s, name: e.target.value }))}
        onBlur={(e) => a.renameStation(st.id, e.target.value)}
        className={field}
      />
      <NamePartners id={st.id} actions={a} />
      <ModeRow
        value={sv?.mode ?? st.mode ?? doc.mode}
        onChange={(m) => set((x) => ({ ...x, mode: m === doc.mode ? null : m }))}
      />
      {sv && (
        <p className="text-xs text-slate-600">
          {sv.layout} · {tn("rail.tracksCount", sv.tracks)} · {tn("rail.edges", sv.platform_edges)} ·{" "}
          {t("rail.box", { length: fmtM(sv.box_length_m), width: fmtM(sv.box_width_m) })}
        </p>
      )}
      {sv?.height && (
        <p className="text-xs text-slate-600">
          {t("rail.levelHeight", {
            rail: sv.height.rail_m.toFixed(1),
            min: sv.height.ground_min_m.toFixed(1),
            max: sv.height.ground_max_m.toFixed(1),
          })}
        </p>
      )}
      <Segmented
        label={t("rail.stationLevel")}
        value={st.level}
        options={levelOpts(t)}
        onChange={(level) => set((s) => ({ ...s, level }))}
      />
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={!!st.existing}
          onChange={(e) => set((s) => ({ ...s, existing: e.target.checked || undefined }))}
        />
        <span>
          {t("rail.existingStation")}
          <span className="block text-xs text-slate-600">{t("rail.existingStationHint")}</span>
        </span>
      </label>
      <Row label={t("rail.sidePlatforms")}>
        <Num
          label={t("rail.sidePlatforms")}
          unit=""
          // A station needs a platform: without an island, at least one side platform.
          min={st.island_platforms > 0 ? 0 : 1}
          value={st.side_platforms}
          onChange={(v) =>
            set((s) => ({ ...s, side_platforms: platformCounts(v, s.island_platforms).sides }))
          }
        />
      </Row>
      <Row label={t("rail.islandPlatforms")}>
        <Num
          label={t("rail.islandPlatforms")}
          unit=""
          value={st.island_platforms}
          onChange={(v) =>
            set((s) => {
              // Taking the last island away leaves a side platform, never 0 + 0.
              const { sides, islands } = platformCounts(s.side_platforms, v);
              return { ...s, island_platforms: islands, side_platforms: sides };
            })
          }
        />
      </Row>
      <Row label={t("rail.platformLength")}>
        <Num
          label={t("rail.platformLength")}
          unit="m"
          min={20}
          // Longer than the library holds likely for the system is flagged; a short halt is the train check's matter.
          plausible={[20, ruleRange("platform_length_m", sv?.mode ?? st.mode ?? doc.mode)?.[1] ?? Infinity]}
          value={st.platform_length_m}
          onChange={(v) => set((s) => ({ ...s, platform_length_m: v }))}
        />
      </Row>
      {/* A compass bearing, as on a map: the stored angle is counter-clockwise from east, and typed as a bearing
          the station turned the wrong way (Syria test). */}
      <Row label={t("rail.bearing")}>
        <Num
          label={t("rail.bearing")}
          unit="°"
          wrap={360}
          value={bearingOf(st.rotation_deg)}
          onChange={(v) => set((s) => ({ ...s, rotation_deg: rotationOf(v) }))}
        />
      </Row>
      <p className="text-xs text-slate-600">{t("rail.bearingHint")}</p>
      {a.local && (
        <AlignToTrack
          onAlign={() => {
            const r = rotationAlongTrack(st, doc, view, a.local!);
            if (r !== null) set((s) => ({ ...s, rotation_deg: r }));
            return r !== null;
          }}
        />
      )}
      {sv?.shape && <StationShapeInspector st={st} shape={sv.shape} set={set} />}
      <span className="text-slate-700">{t("station.features")}</span>
      <SymbolPicker
        options={STATION_FEATURES}
        value={cleanFeatures(st.features)}
        label={t("station.features")}
        onChange={(f) => set((s) => ({ ...s, features: f.length ? f : undefined }))}
        t={t}
      />
      <Notes key={st.id} value={st.note} onChange={(note) => set((s) => ({ ...s, note }))} />
      <Remove what={t("rail.deleteStation")} onClick={() => a.remove(st.id)} />
    </Section>
  );
}

/**
 * Purpose: the text that says which way a turnout or double junction branches off: left or right looking from
 * its track's start towards its end, and on a double track the track it sits on.
 * Inputs: the switch and the drawing. Output: the message key.
 */
export function sideKey(sw: Switch, doc: Network): MessageKey {
  const right = sw.side < 0;
  const double = doc.tracks.find((t) => t.id === sw.track)?.tracks === 2;
  if (sw.kind === "turnout" && double)
    return right ? "rail.switch.side.rightOnDouble" : "rail.switch.side.leftOnDouble";
  return right ? "rail.switch.side.right" : "rail.switch.side.left";
}

export function SwitchInspector({ sw, doc, view, actions: a }: Props & { sw: Switch }) {
  const { t } = useI18n();
  const sv = view.switches.find((x) => x.id === sw.id);
  const set = (f: (x: Switch) => Switch) => a.setDoc(update(doc, "switches", sw.id, f));
  return (
    <Section title={sv?.label ?? t("rail.switch")}>
      {sv && (
        <p className="text-xs text-slate-600">
          {t("rail.switchFacts", {
            length: fmtM(sv.length_m),
            ratio: sv.crossing_ratio_n,
            radius: Math.round(sv.radius_m),
            speed: Math.round(sv.diverging_speed_kmh),
            at: fmtM(sv.s0),
          })}
        </p>
      )}
      <Row label={t("rail.element")}>
        <select
          value={sw.element}
          onChange={(e) => set((x) => ({ ...x, element: e.target.value }))}
          className={input}
        >
          {view.turnouts.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </Row>
      {(sw.kind === "crossover" || sw.kind === "scissors") && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={sw.kind === "scissors"}
            onChange={(e) => set((x) => ({ ...x, kind: e.target.checked ? "scissors" : "crossover" }))}
          />
          {t("rail.scissors")}
        </label>
      )}
      {/* A merge sits at its double track's end, where its single track carries on: no position or side to set. */}
      {sw.kind !== "merge" && (
        <>
          <Row label={t("rail.positionAlong")}>
            <Num
              label={t("rail.positionAlong")}
              unit="m"
              value={sw.s}
              onChange={(s) => set((x) => ({ ...x, s }))}
            />
          </Row>
          {/* Which way "Other side" points, said in words: −1 and +1 were not obvious on a double track (O79). */}
          {(sw.kind === "turnout" || sw.kind === "double_junction") && (
            <p className="text-xs text-slate-600">{t(sideKey(sw, doc))}</p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              className="flex-1 rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
              onClick={() => set((x) => ({ ...x, side: x.side === 1 ? -1 : 1 }))}
            >
              {t("rail.otherSide")}
            </button>
            <button
              type="button"
              className="flex-1 rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
              onClick={() => set((x) => ({ ...x, direction: x.direction === 1 ? -1 : 1 }))}
            >
              {t("rail.reverse")}
            </button>
            {sw.kind !== "turnout" && (
              <button
                type="button"
                className="flex-1 rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
                onClick={() => set((x) => ({ ...x, flip: !x.flip }))}
              >
                {t("rail.mirror")}
              </button>
            )}
          </div>
        </>
      )}
      <AcceptFindings
        key={`accept-${sw.id}`}
        doc={doc}
        issues={view.issues.filter((i) => i.ref_id === sw.id)}
        setDoc={a.setDoc}
      />
      <Notes key={sw.id} value={sw.note} onChange={(note) => set((x) => ({ ...x, note }))} />
      <Remove what={t("rail.deleteSwitch")} onClick={() => a.remove(sw.id)} />
    </Section>
  );
}
