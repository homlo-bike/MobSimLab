import { nextId } from "./doc";
import type { NewTrackOpts } from "./railPanelTypes";
import type { LandXmlImport, Network, Track } from "./types";

/**
 * Purpose: add the tracks of a LandXML file (#291) to a railway drawing: each alignment becomes a track between free
 * ends, with the file's curve points, radii and spiral lengths, and its vertical profile as fixed design heights.
 * The settings for new tracks give the level, power and use, and the number of tracks where the file does not say.
 * Inputs: the drawing (its origin must be the one the file was read for); what the engine read; the settings.
 * Output: the new drawing and the ids of the tracks added.
 */
export function addLandXmlTracks(
  doc: Network,
  imp: LandXmlImport,
  opts: NewTrackOpts,
): { doc: Network; ids: number[] } {
  let id = nextId(doc);
  const tracks: Track[] = imp.tracks.map((l) => ({
    id: id++,
    name: l.name.slice(0, 120),
    start: { type: "free", x: l.start[0], y: l.start[1], level: opts.level },
    end: { type: "free", x: l.end[0], y: l.end[1], level: opts.level },
    points: l.points.map((p) => ({ x: p.x, y: p.y, radius_m: p.radius_m, transition_m: p.transition_m })),
    tracks: l.tracks ?? opts.tracks,
    level: opts.level,
    power: opts.power,
    use: opts.use,
    bed: "auto",
    lead_start_m: 30,
    lead_end_m: 30,
    ...(l.design_profile ? { design_profile: l.design_profile } : {}),
  }));
  return { doc: { ...doc, tracks: [...doc.tracks, ...tracks] }, ids: tracks.map((t) => t.id) };
}
