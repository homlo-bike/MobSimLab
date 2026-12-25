import type { Map as MapLibreMap } from "maplibre-gl";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { LeadRule, LocalConnection } from "../doc";
import type { Branch, Cursor, DraggingRef, EditorState, LatestRef, Selection } from "../editorState";
import type { RailEditorEngine } from "../editorEngine";
import type { RailTool } from "../railPanelTypes";
import type { TrackEnd } from "../trackEnds";
import type { TrackEditResult } from "../trackEdit";
import type { ConsoleKind } from "../../../shell/messageConsole";
import type { Anchor, ConnectionView, LonLat, Network, Track } from "../types";

/** Purpose: what the railway editor hands `useMapEditing`: its state, engine, setters and map lookups. */
export interface MapEditingOptions {
  map: MapLibreMap | null;
  engine: MutableRefObject<RailEditorEngine | null>;
  latest: LatestRef;
  dragging: DraggingRef;
  /** Holds the drawing back while a drag is under way, so the drag is one change to undo. */
  hold: (on: boolean) => void;
  say: (m: string, kind?: "warning" | "error") => void;
  setDoc: Dispatch<SetStateAction<Network | null>>;
  setSel: Dispatch<SetStateAction<Selection | null>>;
  setTool: Dispatch<SetStateAction<RailTool>>;
  setNote: (text: string | null, kind?: ConsoleKind) => void;
  setDraft: Dispatch<SetStateAction<Track | null>>;
  setCursor: Dispatch<SetStateAction<Cursor | null>>;
  connectionAt: (
    pt: { x: number; y: number },
    wantTracks: number | null,
    from?: [number, number] | null,
    /** An anchor that is no hit: the start of the track being drawn. */
    not?: Anchor | null,
  ) => ConnectionView | null;
  /** Names the station tracks of the connection point the next click takes, where points overlap. */
  showHint: (taken: ConnectionView | null) => void;
  /** Whether a station end with connections for `wantTracks` tracks is within `px` of a point. */
  stationEndNear: (pt: { x: number; y: number }, px: number, wantTracks: number) => boolean;
  trackEndAt: (pt: { x: number; y: number }, wantTracks: number | null) => TrackEnd | null;
  connLocal: (a: Anchor) => LocalConnection | null;
  finishDraft: (end: Anchor | null) => number | null;
  /** The station stub drawn for the track being drawn, which goes again if that track is dropped. */
  pendingStub: MutableRefObject<{ draft: number; track: number } | null>;
  startDraft: (start: Anchor, d: Network, level: Track["level"], tracks: 1 | 2) => void;
  minLead: number | LeadRule;
  pxToM: (px: number) => number;
  /** Opens what the clicked error and warning markers are about (indexes into the view's issues) at a point. */
  showIssues: (ns: number[], at: { x: number; y: number }) => void;
  /** The turnout the Turnout tool placed last, whose branch is being drawn (see `branching`). */
  branchOf: MutableRefObject<Branch | null>;
  /** The turnout placed for the track being drawn as its branch, removed again when that is dropped. */
  pendingTurnout: MutableRefObject<{ draft: number; switch: number } | null>;
  /** Applies a split, a join or two single tracks, or says why it could not be made. */
  editTracks: (r: TrackEditResult, done: (ids: number[]) => string) => void;
  /** Degrees to the drawing's local metres. */
  local: (ll: LonLat) => [number, number];
}

/** Purpose: what a map click by one tool works with: the map and the editor's options it uses. */
export type ClickContext = Pick<
  MapEditingOptions,
  | "engine"
  | "latest"
  | "say"
  | "setDoc"
  | "setSel"
  | "setTool"
  | "setNote"
  | "pxToM"
  | "local"
  | "startDraft"
  | "branchOf"
  | "pendingTurnout"
  | "trackEndAt"
  | "showIssues"
  | "editTracks"
  | "setDraft"
  | "setCursor"
  | "connectionAt"
  | "stationEndNear"
  | "connLocal"
  | "finishDraft"
  | "pendingStub"
  | "minLead"
> & { map: MapLibreMap };

/** The editor's state at a click, once it has a drawing. */
export type ClickState = EditorState & { doc: Network };
