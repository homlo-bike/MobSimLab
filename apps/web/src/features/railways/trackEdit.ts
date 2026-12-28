/**
 * Track editing beyond points and settings: split a track in two, join two tracks that meet end to end, and make a
 * double track into two single tracks. Each works on the document and the last build's view, and moves what sits on
 * the track (switches, the planner's signals, single-track stretches, accepted findings, yards, vertical profile)
 * with it. A split leaves two free ends on one point; the engine treats such ends as running through.
 * The edits live in `track-edit/`; this file gives them to the editor, the map clicks and the server under one name.
 */
export { doubleToSingles } from "./track-edit/doubleToSingles";
export { freeEnds, joinSelected, joinTracks, meetingAt, remapSlips, type FreeEnd } from "./track-edit/join";
export { splitTrack } from "./track-edit/split";
export { stationOnTrack, trackHeadingDeg } from "./track-edit/station";
export {
  editViewOf,
  ENDS_MEET_M,
  SPLIT_CLEAR_M,
  type EditView,
  type TrackEditError,
  type TrackEditResult,
} from "./track-edit/shared";
