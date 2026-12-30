import { usePublishChecks } from "../../shell/checks";
import { planFindings, useSimulationFindings } from "../capacity/simulationFindings";
import { useI18n } from "../../i18n/i18n";
import { signalById } from "./doc";
import {
  ChecksSection,
  DiamondSection,
  ExistingSection,
  LevelCrossingsSection,
  SignalsSection,
  SwitchesSection,
  StreetRunningSection,
} from "./RailNetworkSections";
import type { RailPanelProps as Props } from "./railPanelTypes";
import { ServiceLinesPanel } from "./ServiceLinesPanel";
import { PointInspector } from "./PointInspector";
import { useRailDrawingChecks } from "./useRailDrawingChecks";
import { RailSelection } from "./RailSelection";
import {
  NewStationSettings,
  NewSwitchSettings,
  NewTrackSettings,
  RailModeForNew,
} from "./RailPlacingSettings";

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
  const { doc, view, tool, sel, draft, actions: a } = props;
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
  const drawingChecks = useRailDrawingChecks(props);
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
        <RailModeForNew {...props} />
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

      {/* OSM changes under taken-over tracks only with "Select and move" and nothing selected, like the lists (Homlo). */}
      {lists && props.osmChanges}

      {tool === "takeover" && !inspecting && props.takeover}

      {tool === "station" && !inspecting && <NewStationSettings {...props} />}

      {(draft || (tool === "track" && !inspecting)) && <NewTrackSettings {...props} />}

      {(tool === "turnout" || tool === "crossover") && !inspecting && <NewSwitchSettings {...props} />}

      <RailSelection
        props={props}
        kind={kind}
        inspecting={inspecting}
        point={point}
        multi={multi}
        multiIds={multiIds}
      />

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
