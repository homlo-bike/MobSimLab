import { ObjectComments } from "../comments/Comments";
import { ScenarioField } from "../scenarios/ScenarioField";
import { ChangeoverInspector } from "./ChangeoverInspector";
import { signalById } from "./doc";
import { MultiStationInspector, MultiTrackInspector } from "./MultiInspector";
import { SignalInspector, StationInspector, SwitchInspector } from "./RailInspectors";
import type { RailPanelProps as Props } from "./railPanelTypes";
import { TrackInspector } from "./TrackInspector";

/** The railway's list of each kind of object that belongs to scenarios. */
const RAIL_LISTS: Record<string, string | undefined> = {
  station: "stations",
  track: "tracks",
  switch: "switches",
  signal: "signals",
  changeover: "changeovers",
};

/** The kinds of element the railway panel inspects. */
export type RailElementKind = "station" | "track" | "switch" | "signal" | "changeover";

/**
 * Purpose: the railway panel's part for the selected element: its inspector (or the settings several selected
 * tracks or stations share), its scenario field and its comments. The conditions are the panel's own.
 */
export function RailSelection({
  props,
  kind,
  inspecting,
  point,
  multi,
  multiIds,
}: {
  /** The railway panel's props, which the inspectors take. */
  props: Props;
  kind: RailElementKind | null;
  /** An element is selected: the panel shows it, not the network. */
  inspecting: boolean;
  /** A point of a track is picked, which PointInspector shows. */
  point: boolean;
  /** Several tracks or stations are selected (Shift-click). */
  multi: boolean;
  multiIds: number[];
}) {
  const { doc, view, sel } = props;
  return (
    <>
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
    </>
  );
}
