import { useMemo, useRef } from "react";
import { ObjectComments } from "../comments/Comments";
import { focusCommentObject } from "../comments/focus";
import { usePublishChecks } from "../../shell/checks";
import { planFindings, useSimulationFindings } from "../capacity/simulationFindings";
import { ruleOfMessage } from "../../workspace/checkRules";
import { useEngineText } from "../../i18n/engine";
import { hasMessage, type Translate, useI18n } from "../../i18n/i18n";
import { platformCounts, signalById } from "./doc";
import { railIssueFix } from "./railFixes";
import { field, input, levelOpts, Num, Row, Section, Segmented } from "./panelControls";
import { offeredModes, usePlannedModes } from "../../projects/plannedModes";
import { POWER, RAIL_MODES } from "./modes";
import {
  ChecksSection,
  DiamondSection,
  ExistingSection,
  LevelCrossingsSection,
  SignalsSection,
  SwitchesSection,
  StreetRunningSection,
} from "./RailNetworkSections";
import { ChangeoverInspector } from "./ChangeoverInspector";
import { MultiStationInspector, MultiTrackInspector } from "./MultiInspector";
import { SignalInspector, StationInspector, SwitchInspector } from "./RailInspectors";
import type { RailPanelProps as Props } from "./railPanelTypes";
import { ServiceLinesPanel } from "./ServiceLinesPanel";
import { PointInspector } from "./PointInspector";
import { TrackInspector } from "./TrackInspector";
import { ScenarioField } from "../scenarios/ScenarioField";

/** The railway's list of each kind of object that belongs to scenarios. */
const RAIL_LISTS: Record<string, string | undefined> = {
  station: "stations",
  track: "tracks",
  switch: "switches",
  signal: "signals",
  changeover: "changeovers",
};
import type { Power, RailMode, TrackUse } from "./types";

export type {
  NewStationOpts,
  NewSwitchOpts,
  NewTrackOpts,
  RailPanelActions,
  RailPanelProps,
  RailTool,
} from "./railPanelTypes";

/**
 * Purpose: the railway side panel, laid out like the railways tab of the mockup: mode and its
 * design values, settings for new elements, the inspector for the selection, and live checks.
 */
export function RailPanel(props: Props) {
  const { t } = useI18n();
  const issueText = useEngineText();
  // Only the railway systems the project plans to use (Project preferences), and the one chosen now.
  const planned = usePlannedModes();
  const { doc, view, tool, sel, draft, actions: a } = props;
  const p = view.params;
  const kind = sel
    ? doc.stations.some((s) => s.id === sel.id)
      ? "station"
      : doc.tracks.some((t) => t.id === sel.id)
        ? "track"
        : doc.switches.some((s) => s.id === sel.id)
          ? "switch"
          : signalById(doc, sel.id, view.signals)
            ? "signal"
            : doc.changeovers?.some((c) => c.id === sel.id)
              ? "changeover"
              : null
    : null;
  const issues = [...view.issues, ...(props.extraIssues ?? [])];
  // The top bar's checks are of the drawing, not of a track half drawn (B098).
  const drawn = props.drawnIssues ?? view.issues;
  const published = [...drawn, ...(props.extraIssues ?? [])];
  // The panel's actions as they are now: the checks below are kept between renders, and their links call these.
  const latestActions = useRef(a);
  latestActions.current = a;
  // The checks with what each is about and how to fix it, worked out again only when the findings or the drawing
  // change. Worked out on every render, the 3,535 checks of the Syria railway with their fixes made hundreds of MB
  // a minute for the page to collect, and a phone browser closed the tab (phone crash, 23 Dec 2026).
  const drawingChecks = useMemo(() => {
    // Name what a check is about, so the list says where without clicking each one.
    const about = (id: number | null): string | undefined => {
      if (id === null) return undefined;
      const st = doc.stations.find((x) => x.id === id);
      if (st) return st.name || `${t("rail.station")} ${id}`;
      const tr = doc.tracks.find((x) => x.id === id);
      if (tr) return tr.name || t("rail.trackN", { id });
      if (doc.switches.some((x) => x.id === id)) return `${t("rail.switch")} ${id}`;
      const co = doc.changeovers?.find((x) => x.id === id);
      if (co) return co.name || t("rail.changeover");
      return undefined;
    };
    // A network check's finding says which of its layers it comes from.
    const detail = (i: (typeof issues)[number]): string | undefined => {
      const what = about(i.ref_id);
      if (!i.layer) return what;
      const layer = t(i.layer === 3 ? "rail.netcheck.layer3" : "rail.netcheck.layer2");
      return what ? `${layer} · ${what}` : layer;
    };
    // What to do about a check, under it in the Checks list (the fixes list, approved group by group).
    const fixOf = (i: (typeof issues)[number]) => {
      const local = a.local;
      if (!local) return {};
      const f = railIssueFix(
        i,
        {
          doc,
          setDoc: (d) => latestActions.current.setDoc(d),
          select: (x) => latestActions.current.select(x),
          showIssue: (at, ref) => latestActions.current.showIssue(at, ref),
          local,
          remove: (id) => latestActions.current.remove(id),
          signals: view.signals,
          stations: view.stations,
        },
        {
          setRadius: (radius) => t("fix.setRadius", { radius }),
          widenAll: t("fix.widenAll"),
          showPoint: t("fix.showPoint"),
          showSteepest: t("fix.showSteepest"),
          makeElevated: t("fix.makeElevated"),
          makeUnderground: t("fix.makeUnderground"),
          adviceRampLength: t("fix.advice.rampLength"),
          adviceStationGround: t("fix.advice.stationGround"),
          setStorage: t("fix.setStorage"),
          deleteTrack: t("fix.deleteTrack"),
          selectTrack: t("fix.selectTrack"),
          removeExtraPoints: t("fix.removeExtraPoints"),
          addChangeover: t("fix.addChangeover"),
          matchLevel: t("fix.matchLevel"),
          deleteChangeover: t("fix.deleteChangeover"),
          adviceJoinStorage: t("fix.advice.joinStorage"),
          adviceSameGauge: t("fix.advice.sameGauge"),
          lengthenPlatform: (length) => t("fix.lengthenPlatform", { length }),
          selectStation: t("fix.selectStation"),
          selectSwitch: t("fix.selectSwitch"),
          selectSignal: t("fix.selectSignal"),
          makeMainSignal: t("fix.makeMainSignal"),
          deleteSignal: t("fix.deleteSignal"),
          adviceDiamondFlat: t("fix.advice.diamondFlat"),
          resetSignals: t("rail.resetSignals"),
        },
      );
      return {
        ...(f.advice ? { advice: f.advice } : {}),
        ...(f.fixes?.length ? { fixes: f.fixes } : {}),
      };
    };
    return published.map((i, k) => ({
      severity: i.severity,
      // The drawing's own findings, which a run that builds it finds again (SIM-1).
      ...(k < drawn.length ? { drawing: true } : {}),
      text: issueText(i),
      ...(detail(i) ? { detail: detail(i) } : {}),
      ...(i.at || i.ref_id ? { onShow: () => latestActions.current.showIssue(i.at, i.ref_id) } : {}),
      // A check about a service line (trips that could not run) opens the line, as a comment on it does.
      ...(i.line !== undefined && !i.at && !i.ref_id
        ? { serviceLine: i.line, onShow: () => focusCommentObject("service-line", i.line!) }
        : {}),
      ...(ruleOfMessage(i.msg?.key) ? { rule: ruleOfMessage(i.msg?.key) } : {}),
      ...(i.accepted !== undefined ? { accepted: true } : {}),
      ...(i.trips_lost ? { tripsLost: i.trips_lost } : {}),
      ...fixOf(i),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the findings and the drawing they are of, see above
  }, [
    view.issues,
    props.drawnIssues,
    props.extraIssues,
    doc,
    view.signals,
    view.stations,
    a.local,
    t,
    issueText,
  ]);
  // What the last simulation replay found about the railway's lines, which their plan overlooked.
  const simulation = planFindings(useSimulationFindings(), "rail:", t);
  // In a project the checks go to the notifications button in the top bar; on its own the panel lists them.
  const checksElsewhere = usePublishChecks(
    "rail",
    props.checking ? `${t("checks.railway")} · ${t("rail.checking")}` : t("checks.railway"),
    [
      ...(props.error ? [{ severity: "error" as const, text: props.error }] : []),
      ...drawingChecks,
      ...simulation.map((f) => ({
        severity: "warning" as const,
        text: f.text,
        detail: f.detail,
        ...(f.at ? { onShow: () => a.showIssue(f.at, null) } : {}),
      })),
    ],
  );

  // A selected object shows only its own settings; the tools that place new elements show their settings and the
  // mode they use; otherwise the network: its figures, lines and lists.
  const inspecting = kind !== null && sel !== null;
  // A point of a track picked on the map: only its settings, so it reads as the one being edited (Homlo).
  const point = inspecting && kind === "track" && (sel.pi !== undefined || !!sel.end);
  // Several tracks or stations picked with Shift-click: only the settings they share.
  const multiIds = sel ? [sel.id, ...(sel.more ?? [])] : [];
  const multi = multiIds.length > 1;
  const placing = !inspecting && (draft !== null || PLACING.includes(tool));
  const network = !inspecting;
  // The network's lists (service lines, switches, signals…) only with "Select and move" and nothing selected; the
  // service lines also while the "Create service line" tool picks a line's stops, which shows that line there.
  const lists = network && !draft && tool === "select";

  return (
    <div className="flex flex-col gap-3 p-4 text-sm">
      <h2 className="text-xl font-semibold">{t("rail.title")}</h2>
      {/* The mode is for what is placed next, and the first choice in an empty drawing. */}
      {(placing || doc.tracks.length + doc.stations.length === 0) && !inspecting && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-600">{t("rail.modeForNew")}</span>
            <select
              value={doc.mode}
              onChange={(e) => a.setMode(e.target.value as RailMode)}
              className={field}
            >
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
      )}
      {network && !draft && (
        <>
          {doc.tracks.length > 0 && (
            <button
              type="button"
              onClick={a.fit}
              className="rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
            >
              {t("rail.zoomAll")}
            </button>
          )}
        </>
      )}
      {point && <PointInspector t={doc.tracks.find((s) => s.id === sel!.id)!} {...props} />}
      {inspecting && !point && (
        <button
          type="button"
          onClick={() => a.select(null)}
          className="self-start rounded border border-slate-300 px-2 py-1 hover:bg-slate-100"
        >
          {t("rail.backToNetwork")}
        </button>
      )}
      {inspecting && !point && (kind === "track" || kind === "station") && (
        <p className="text-xs text-slate-500">{t("rail.multi.shiftHint")}</p>
      )}

      {network && !draft && props.osmChanges}

      {tool === "takeover" && !inspecting && props.takeover}

      {tool === "station" && !inspecting && (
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
      )}

      {(draft || (tool === "track" && !inspecting)) && (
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
      )}

      {(tool === "turnout" || tool === "crossover") && !inspecting && (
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
      )}

      {inspecting && multi && kind === "station" && <MultiStationInspector ids={multiIds} {...props} />}
      {inspecting && multi && kind === "track" && <MultiTrackInspector ids={multiIds} {...props} />}
      {inspecting && !multi && kind === "station" && (
        <StationInspector st={doc.stations.find((s) => s.id === sel!.id)!} {...props} />
      )}
      {inspecting && !point && !multi && kind === "track" && (
        <TrackInspector t={doc.tracks.find((s) => s.id === sel!.id)!} {...props} />
      )}
      {inspecting && kind === "switch" && (
        <SwitchInspector sw={doc.switches.find((s) => s.id === sel!.id)!} {...props} />
      )}
      {inspecting && kind === "signal" && (
        <SignalInspector sg={signalById(doc, sel!.id, view.signals)!} {...props} />
      )}
      {inspecting && kind === "changeover" && (
        <ChangeoverInspector c={doc.changeovers!.find((x) => x.id === sel!.id)!} {...props} />
      )}
      {inspecting && !point && !multi && sel && kind && RAIL_LISTS[kind] && (
        <ScenarioField object={{ kind: "railway", list: RAIL_LISTS[kind]!, key: String(sel.id) }} />
      )}
      {/* Generated signals get new ids when the design changes, so only the planner's own carry comments. */}
      {kind &&
        !point &&
        kind !== "changeover" &&
        sel &&
        !multi &&
        (kind !== "signal" || doc.signals?.some((s) => s.id === sel.id)) && (
          <ObjectComments type={kind} id={sel.id} />
        )}

      {network && !draft && (tool === "select" || tool === "line") && (
        <ServiceLinesPanel
          doc={doc}
          view={view}
          setDoc={a.setDoc}
          show={a.showIssue}
          fitPlaces={a.fitPlaces}
          checksInMenu={checksElsewhere}
          {...props.service}
        />
      )}

      {/* The network's lists only when they hold something. */}
      {lists && doc.switches.length > 0 && (
        <SwitchesSection doc={doc} view={view} selected={null} actions={a} />
      )}

      {lists && (view.signals.length > 0 || view.signals_edited) && (
        <SignalsSection view={view} actions={a} />
      )}

      {lists && props.existingRailways && (view.existing_joins.length > 0 || view.existing_count > 0) && (
        <ExistingSection view={view} actions={a} />
      )}

      {lists && <DiamondSection doc={props.doc} view={view} actions={a} />}

      {lists && view.street_running.length > 0 && <StreetRunningSection view={view} actions={a} />}

      {lists && view.level_crossings.length > 0 && <LevelCrossingsSection view={view} actions={a} />}

      {checksElsewhere ? null : (
        <ChecksSection
          view={view}
          issues={issues}
          error={props.error}
          checking={props.checking}
          actions={a}
        />
      )}
    </div>
  );
}

/** The tools whose settings are for the next element placed. */
const PLACING: readonly string[] = ["station", "track", "turnout", "crossover", "signal"];

/** Purpose: the electrification of a mode in words ("overhead", "third rail"), else the engine's id. */
function electrification(t: Translate, id: string): string {
  const key = `rail.power.${id}`;
  return hasMessage(key) ? t(key).toLowerCase() : id.replace("_", " ");
}
