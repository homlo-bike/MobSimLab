/** The railway changes for agents that add or change a station (`railEdit.ts`, `railwayChange`). */
import { addStation, fallbackStationName, update } from "../../features/railways/doc";
import { editViewOf, stationOnTrack, trackHeadingDeg } from "../../features/railways/trackEdit";
import type { Station } from "../../features/railways/types";
import type { RailEditAsk } from "../railEdit";
import {
  ALONG_TRACK_DEG,
  type Change,
  checkPlatforms,
  lineAngleDeg,
  local,
  pickKeys,
  setProps,
  station,
  STATION_KEYS,
  STATION_NEAR_TRACK_M,
  STATION_ON_TRACK_M,
} from "./common";

/**
 * Purpose: add a station for an agent, as the railway tool's Station tool does: placed by its map position, named,
 * and on a drawn track it is placed on, turned along it. Side effects: sets the change's railway and what it made.
 */
export function addStationChange(ch: Change, ask: Extract<RailEditAsk, { action: "add_station" }>): void {
  const sides = ask.side_platforms ?? 0;
  const islands = ask.island_platforms ?? 1;
  // addStation gives a station with no platforms a side platform, as the editor's Station tool does. An agent
  // that asked for none is refused instead, as change_station refuses it, so it is never given one it did not
  // ask for without being told.
  if ((Math.round(sides) || 0) <= 0 && (Math.round(islands) || 0) <= 0)
    throw new Error(
      "a station needs at least one platform: give it side_platforms (1 or 2) or island_platforms (1 or more)",
    );
  const view = ch.e.build(ch.doc, null);
  const [d, id] = addStation(ch.doc, local(ch, ask.lonlat), {
    level: ask.level ?? "street",
    sides,
    islands,
    platformLength: ask.platform_length_m ?? view.params.platform_length_m ?? 120,
    name: ask.name?.trim() || fallbackStationName(ch.doc),
  });
  ch.doc = update(d, "stations", id, (s) => setProps(s, pickKeys(ask, STATION_KEYS) as Partial<Station>));
  ch.made = id;
  checkPlatforms(ch, id);
  // On a drawn track: on its line, turned along it, and the track runs through it, as a station dropped on a
  // track in the editor (B059 / O53). Without this an agent's station stayed at 0° beside the track and took
  // a second save to turn (Syria, 23 Dec 2026). Only a point on the track itself, and not with a rotation_deg
  // across it: a station of another line beside the track or crossing it (an interchange, a parallel
  // corridor) stays its own (review of PR 941). Near a track but not on it, or where it cannot go on it (near
  // its end, in a switch), it is at least turned along the track, unless the agent gave rotation_deg.
  const hit = ch.e.nearestTrack(ask.lonlat, STATION_NEAR_TRACK_M);
  if (hit && ch.doc.tracks.some((t) => t.id === hit.track)) {
    const ev = editViewOf(view);
    const heading = trackHeadingDeg(ev, hit.track, hit.s, (ll) => local(ch, ll));
    const along =
      ask.rotation_deg === undefined ||
      (heading !== null && lineAngleDeg(ask.rotation_deg, heading) <= ALONG_TRACK_DEG);
    let on = false;
    if (hit.distance <= STATION_ON_TRACK_M && along) {
      // The track gives the station its direction and curve: a radius asked for is the track's there.
      const plain = update(ch.doc, "stations", id, (s) => {
        const out = { ...s };
        delete out.curve_radius_m;
        return out;
      });
      const r = stationOnTrack(plain, ev, id, hit.track, hit.s, (ll) => local(ch, ll));
      if ("doc" in r) {
        ch.doc = r.doc;
        ch.madeIds = r.ids;
        on = true;
      }
    }
    if (!on && ask.rotation_deg === undefined && heading !== null)
      ch.doc = update(ch.doc, "stations", id, (s) => ({ ...s, rotation_deg: heading }));
  }
}

/** Purpose: change a station's properties or move it. Side effects: sets the change's railway and what it made. */
export function changeStationChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "change_station" }>,
): void {
  station(ch, ask.station);
  const at = ask.lonlat ? local(ch, ask.lonlat) : null;
  ch.doc = update(ch.doc, "stations", ask.station, (s) => ({
    ...setProps(s, pickKeys(ask, STATION_KEYS) as Partial<Station>),
    ...(at ? { x: at[0], y: at[1] } : {}),
  }));
  ch.made = ask.station;
  checkPlatforms(ch, ask.station);
}
