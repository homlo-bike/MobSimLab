/**
 * The railway changes for agents that draw, change or remove tracks, take existing railways over, join track ends,
 * make yards and accept findings (`railEdit.ts`, `railwayChange`).
 */
import { pickConnection } from "../../features/railways/connectionPick";
import {
  acceptFinding,
  acceptFindings,
  findingTarget,
  autoLeads,
  deleteElement,
  kindOf,
  type LeadRule,
  type LocalConnection,
  newTrack,
  nextId,
  turnoutFacingBranch,
  update,
  withdrawFinding,
} from "../../features/railways/doc";
import { sameAnchor } from "../../features/railways/editorState";
import { joinEnds } from "../../features/railways/joinEnds";
import {
  mergeAtFreeEnds,
  mergeLengthM,
  mergeTurnout,
  stationStub,
  stubLengthM,
  withoutMerges,
} from "../../features/railways/merges";
import { needsPins, pinSwitches } from "../../features/railways/switchPins";
import { lineKey, takeOver } from "../../features/railways/takeover";
import {
  withTrackCount,
  freeTrackEnds,
  joinAtFreeEnds,
  tracksMeetingAt,
} from "../../features/railways/trackEnds";
import { MAX_TIDY_M, tidyTrack } from "../../features/railways/tidyPoints";
import type { Anchor, Pi, RailView, Track, Yard } from "../../features/railways/types";
import type { RailEditAsk, TrackEndAsk } from "../railEdit";
import {
  type Change,
  linesOnOffer,
  local,
  pickKeys,
  points,
  setProps,
  station,
  track,
  TRACK_KEYS,
  withConstruction,
} from "./common";

/** Purpose: draw a track between stations, switch legs, track ends or map points, as the railway tool does: the station end and its station tracks that face the track, the straight leads, and a merge onto an end with the other number of tracks. Side effects: sets the change's railway and the track made. */
export function addTrackChange(ch: Change, ask: Extract<RailEditAsk, { action: "add_track" }>): void {
  const view = ch.e.build(ch.doc, null);
  const tracks = ask.tracks ?? 2;
  const level = ask.level ?? "street";
  const via = points(ch, ask.via, level);
  const conns = view.connections;
  const connLocal = (a: Anchor): LocalConnection | null => {
    const c = conns.find((x) => sameAnchor(x.anchor, a));
    if (!c) return null;
    const b = (c.bearing_deg * Math.PI) / 180;
    return { p: local(ch, c.lonlat), dir: [Math.sin(b), Math.cos(b)] };
  };
  const switchAnchor = (end: { switch: number; leg?: number }): Anchor => {
    if (!ch.doc.switches.some((w) => w.id === end.switch))
      throw new Error(
        `the railway has no switch ${end.switch}; its switches are: ${ch.doc.switches.map((w) => w.id).join(", ") || "none"}`,
      );
    return { type: "switch", switch: end.switch, leg: end.leg ?? 0 };
  };
  // A drawn track's free end, or one line of a double track's end (Homlo, 17 and 18 Dec 2026).
  const ends = freeTrackEnds(ch.doc, view);
  const trackEndOf = (end: { track: number; end: "start" | "end"; line?: 0 | 1 }) => {
    const t = track(ch, end.track);
    if (end.line !== undefined && t.tracks !== 2)
      throw new Error(`line: track ${end.track} is a single track, with no lines to choose from`);
    const te = ends.find((x) => x.track === end.track && x.end === end.end && x.line === end.line);
    if (!te) {
      const meeting = tracksMeetingAt(ch.doc, end.track, end.end);
      if (meeting.length)
        throw new Error(
          `the ${end.end} of track ${end.track} is not a free end: ` +
            (meeting.length === 1
              ? `track ${meeting[0]} already meets it there. To carry the line on, start from the other end of that track`
              : `tracks ${meeting.join(" and ")} already meet it there. To carry the line on, start from the other end of one of them`) +
            "; to branch off, put a switch on a track (add_rail_switch) and start from its free leg",
        );
      throw new Error(
        `the ${end.end} of track ${end.track} is not a free end: it is joined to a station, switch or merge`,
      );
    }
    if (end.line !== undefined && tracks !== 1)
      throw new Error("a track on one line of a double track's end is a single track: give tracks 1");
    return te;
  };
  const posOf = (end: TrackEndAsk): [number, number] => {
    if ("lonlat" in end) return local(ch, end.lonlat);
    if ("track" in end) {
      const te = trackEndOf(end);
      return [te.x, te.y];
    }
    if ("switch" in end) {
      const c = connLocal(switchAnchor(end));
      if (!c) throw new Error(`switch ${end.switch} has no leg ${end.leg ?? 0} to join`);
      return c.p;
    }
    const s = station(ch, end.station);
    return [s.x, s.y];
  };
  // The station tracks an agent named (numbered from 1, as the railway's findings number them), at the
  // station end facing where the track comes from.
  const chosenTracks = (
    s: { id: number; name: string },
    wanted: number[],
    toward: [number, number],
    not: Anchor | null,
  ): Anchor => {
    const want = [...wanted].sort((a, b) => a - b).map((n) => n - 1);
    if (want.length !== tracks)
      throw new Error(
        `a ${tracks === 2 ? "double" : "single"} track joins ${tracks === 2 ? "two adjacent station tracks" : "one station track"}; station_tracks names ${wanted.length}`,
      );
    const atStation = conns.filter(
      (c) => c.anchor.type === "station" && c.anchor.station === s.id && c.tracks === tracks,
    );
    const fit = atStation.filter(
      (c) =>
        c.anchor.type === "station" &&
        [...c.anchor.tracks].sort((a, b) => a - b).join(",") === want.join(",") &&
        !(not && sameAnchor(c.anchor, not)),
    );
    const options = [
      ...new Set(
        atStation.map((c) =>
          c.anchor.type === "station" ? c.anchor.tracks.map((k) => k + 1).join(" and ") : "",
        ),
      ),
    ];
    if (!fit.length)
      throw new Error(
        `station ${s.id} ${s.name} has no ${tracks === 2 ? "pair of adjacent station tracks" : "station track"} ${wanted.join(" and ")} to join; it has ${options.join("; ") || "none"} for a ${tracks === 2 ? "double" : "single"} track`,
      );
    const d = (c: (typeof fit)[number]) => {
      const [x, y] = local(ch, c.lonlat);
      return Math.hypot(x - toward[0], y - toward[1]);
    };
    return fit.reduce((a, b) => (d(b) < d(a) ? b : a)).anchor;
  };
  /** The merge leg of a stub out of two station tracks, added to the drawing. */
  const stubAt = (s: { id: number; name: string }, wanted: number[], toward: [number, number]): Anchor => {
    const want = [...wanted].sort((a, b) => a - b).map((n) => n - 1);
    const pick = (k: number[]) =>
      conns
        .filter(
          (c) =>
            c.anchor.type === "station" &&
            c.anchor.station === s.id &&
            [...c.anchor.tracks].sort((a, b) => a - b).join(",") === k.join(","),
        )
        .map((c) => ({
          c,
          d: Math.hypot(local(ch, c.lonlat)[0] - toward[0], local(ch, c.lonlat)[1] - toward[1]),
        }))
        .sort((a, b) => a.d - b.d)[0]?.c;
    const two = pick(want);
    if (!two || two.anchor.type !== "station")
      throw new Error(
        `station ${s.id} ${s.name} has no pair of adjacent station tracks ${wanted.join(" and ")} to join`,
      );
    const a = two.anchor;
    const at = (k: number) =>
      conns.find(
        (c) =>
          c.anchor.type === "station" &&
          c.anchor.station === a.station &&
          c.anchor.end === a.end &&
          c.anchor.tracks.length === 1 &&
          c.anchor.tracks[0] === k,
      );
    const [c0, c1] = [at(want[0]!), at(want[1]!)];
    const m = view.modes[two.mode]?.params ?? view.params;
    const element = m.default_turnout || view.params.default_turnout;
    const option = (view.modes[two.mode]?.turnouts ?? view.turnouts).find((o) => o.id === element);
    const stationE =
      c0 && c1
        ? Math.hypot(
            local(ch, c0.lonlat)[0] - local(ch, c1.lonlat)[0],
            local(ch, c0.lonlat)[1] - local(ch, c1.lonlat)[1],
          )
        : m.track_centre_m;
    const length = stubLengthM(
      stationE,
      m.track_centre_m,
      m.min_radius_m,
      mergeLengthM(option, m.track_centre_m),
    );
    const lc = connLocal(a);
    if (!lc || !element) throw new Error(`station ${s.id} ${s.name}: its station tracks could not be placed`);
    const [d, leg] = stationStub(
      ch.doc,
      { anchor: a, ...lc },
      length,
      {
        level: two.level,
        power: ask.power ?? "auto",
        use: ask.use ?? "running",
        ...(two.mode !== ch.doc.mode ? { mode: two.mode } : {}),
      },
      element,
    );
    ch.doc = d;
    return leg;
  };
  const anchorAt = (end: TrackEndAsk, toward: [number, number], not: Anchor | null): Anchor => {
    if ("lonlat" in end) {
      const [x, y] = local(ch, end.lonlat);
      return { type: "free", x, y, level };
    }
    if ("switch" in end) return switchAnchor(end);
    if ("track" in end) {
      const te = trackEndOf(end);
      return { type: "free", x: te.x, y: te.y, level: te.level };
    }
    const s = station(ch, end.station);
    // A single track onto two station tracks: a short double track out of the station merges into it
    // (Homlo, 18 Dec 2026).
    if (end.station_tracks?.length === 2 && tracks === 1) return stubAt(s, end.station_tracks, toward);
    if (end.station_tracks) return chosenTracks(s, end.station_tracks, toward, not);
    const hits = conns
      .filter(
        (c) =>
          c.anchor.type === "station" &&
          c.anchor.station === end.station &&
          c.tracks === tracks &&
          !(not && sameAnchor(c.anchor, not)),
      )
      .map((c) => ({ c, px: 0, at: local(ch, c.lonlat) }));
    const c = pickConnection(hits, conns, toward);
    if (!c)
      throw new Error(
        `station ${s.id} ${s.name} has no free connection for a ${tracks === 2 ? "double" : "single"} track; ` +
          "give it more platforms, or draw the track with the other number of tracks",
      );
    return c.anchor;
  };
  const fromPos = posOf(ask.from);
  const toPos = posOf(ask.to);
  const start = anchorAt(ask.from, via[0] ? [via[0].x, via[0].y] : toPos, null);
  const last = via[via.length - 1];
  const end = anchorAt(ask.to, last ? [last.x, last.y] : fromPos, start);
  let t: Track = {
    ...newTrack(ch.doc, start, { tracks, level, power: ask.power ?? "auto", use: ask.use ?? "running" }),
    points: via,
    end,
  };
  t = withConstruction(setProps(t, pickKeys(ask, TRACK_KEYS) as Partial<Track>), ask.construction);
  const leadMin = Math.max(8, view.params.recommended_radius_m * 0.08);
  const rule: LeadRule = {
    min: leadMin,
    atTurnout: (a) => {
      const sv = a.type === "switch" ? view.switches.find((x) => x.id === a.switch) : undefined;
      return sv ? Math.max(8, sv.radius_m * 0.08) : null;
    },
  };
  const endC = end.type !== "free" ? connLocal(end) : null;
  const [d1, startC] = turnoutFacingBranch(ch.doc, t, connLocal(start), endC?.p ?? null);
  t = autoLeads(t, startC, endC, null, rule);
  const [d2, id] = joinAtFreeEnds({ ...d1, tracks: [...d1.tracks, t] }, t.id, {
    anchorAt: (a) => connLocal(a)?.p ?? null,
    radiusM: view.params.recommended_radius_m,
  });
  // Onto an end with the other number of tracks: the two meet in a merge.
  ch.doc = mergeAtFreeEnds(d2, id, (x) => mergeTurnout(view, x, d2));
  ch.made = id;
}

/** Purpose: change a track's properties, corner points or the station tracks its ends join. Side effects: sets the change's railway and what it made. */
export function changeTrackChange(ch: Change, ask: Extract<RailEditAsk, { action: "change_track" }>): void {
  const old = track(ch, ask.track);
  const corners = ask.corners?.map((c): Pi => {
    const [x, y] = local(ch, c.lonlat);
    return {
      x,
      y,
      ...(c.radius_m !== undefined ? { radius_m: c.radius_m } : {}),
      ...(c.transition_m !== undefined ? { transition_m: c.transition_m } : {}),
      level: c.level ?? ask.level ?? old.level,
    };
  });
  // Join an end at a station to other station tracks of the same station end (numbered from 1).
  const rejoin = <A extends Anchor | null>(a: A, wanted: number[] | undefined, which: string): A | Anchor => {
    if (!wanted) return a;
    if (!a || a.type !== "station")
      throw new Error(`${which}_station_tracks: the track's ${which} is not at a station`);
    const want = [...wanted].sort((x, y) => x - y).map((n) => n - 1);
    const count = ask.tracks ?? old.tracks;
    if (want.length !== count)
      throw new Error(
        `a ${count === 2 ? "double" : "single"} track joins ${count === 2 ? "two adjacent station tracks" : "one station track"}; ${which}_station_tracks names ${wanted.length}`,
      );
    const conns = ch.e
      .build(ch.doc, null)
      .connections.filter(
        (c) => c.anchor.type === "station" && c.anchor.station === a.station && c.anchor.end === a.end,
      );
    const fit = conns.find(
      (c) =>
        c.anchor.type === "station" &&
        c.tracks === count &&
        [...c.anchor.tracks].sort((x, y) => x - y).join(",") === want.join(","),
    );
    if (!fit) {
      const options = conns
        .filter((c) => c.tracks === count && c.anchor.type === "station")
        .map((c) => (c.anchor.type === "station" ? c.anchor.tracks.map((k) => k + 1).join(" and ") : ""));
      throw new Error(
        `station ${a.station} has no ${count === 2 ? "pair of adjacent station tracks" : "station track"} ${wanted.join(" and ")} at this end; it has ${[...new Set(options)].join("; ") || "none"}`,
      );
    }
    return fit.anchor;
  };
  // A single track has nothing to merge: its merges go, the tracks from their legs ending where they were.
  if (ask.tracks === 1 && old.tracks === 2) ch.doc = withoutMerges(ch.doc, ask.track);
  // A new number of tracks refits the station ends to connections of that number, as the track inspector does.
  const recount = ask.tracks !== undefined && ask.tracks !== old.tracks;
  const refit = recount ? withTrackCount(old, ask.tracks!, ch.e.build(ch.doc, null).connections) : old;
  const start = ask.start_station_tracks ? rejoin(old.start, ask.start_station_tracks, "start") : refit.start;
  const finish = ask.end_station_tracks ? rejoin(old.end, ask.end_station_tracks, "end") : refit.end;
  ch.doc = update(ch.doc, "tracks", ask.track, (t) => {
    const out = {
      ...withConstruction(setProps(t, pickKeys(ask, TRACK_KEYS) as Partial<Track>), ask.construction),
      ...(ask.via ? { points: points(ch, ask.via, ask.level ?? old.level) } : {}),
      ...(corners ? { points: corners } : {}),
      start,
      end: finish,
    };
    // A single track has no single-track stretches.
    if (recount && ask.tracks === 1) delete out.single;
    return out;
  });
  if (ask.tidy_m !== undefined) {
    if (!(ask.tidy_m > 0 && ask.tidy_m <= MAX_TIDY_M))
      throw new Error(`tidy_m must be more than 0 and at most ${MAX_TIDY_M}`);
    // Its bridges, tunnels, single stretches and signals are saved by chainage: measured on the track as built now.
    const built = ch.e.build(ch.doc, null).tracks.find((t) => t.id === ask.track);
    const centre = built?.centre.map((ll) => local(ch, ll)) ?? [];
    const done = tidyTrack(ch.doc, ask.track, ask.tidy_m, centre);
    if (done) ch.doc = done.doc;
    ch.tidied = {
      track: ask.track,
      dropped: done?.dropped ?? 0,
      moved_m: Math.round((done?.moved_m ?? 0) * 10) / 10,
    };
  }
  ch.made = ask.track;
}

/** Purpose: remove a station, track, switch, signal or changeover point. Side effects: sets the change's railway. */
export function removeChange(ch: Change, ask: Extract<RailEditAsk, { action: "remove" }>): void {
  const view = ch.e.build(ch.doc, null);
  const kind = kindOf(ch.doc, ask.id, view.signals);
  if (!kind)
    throw new Error(`the railway has no station, track, switch, signal or changeover point ${ask.id}`);
  const at = (a: Anchor): [number, number] | null => {
    const c = view.connections.find((x) => sameAnchor(x.anchor, a));
    return c ? local(ch, c.lonlat) : null;
  };
  ch.doc = deleteElement(ch.doc, ask.id, at, view.signals);
}

/** Purpose: make or change a yard of storage tracks. Side effects: sets the change's railway and the yard made. */
export function setYardChange(ch: Change, ask: Extract<RailEditAsk, { action: "set_yard" }>): void {
  const yards = ch.doc.yards ?? [];
  if (ask.yard !== undefined && ask.tracks && !ask.tracks.length)
    throw new Error(
      "tracks is empty: leave tracks out to keep the yard's tracks, or use remove_yard to remove the yard",
    );
  for (const id of ask.tracks ?? []) {
    const t = track(ch, id);
    if (t.use !== "storage")
      throw new Error(
        `track ${id} is a running track; a yard holds storage tracks (change_rail_track use storage)`,
      );
  }
  const taken = new Set(ask.tracks ?? []);
  if (ask.yard !== undefined && !yards.some((y) => y.id === ask.yard))
    throw new Error(
      `the railway has no yard ${ask.yard}; its yards are: ${yards.map((y) => `${y.id} ${y.name}`).join(", ") || "none"}`,
    );
  const id = ask.yard ?? nextId(ch.doc);
  if (ask.yard === undefined && !taken.size) throw new Error("a new yard needs its storage tracks");
  // A track is in one yard at a time, as in the track inspector.
  const others = yards
    .filter((y) => y.id !== id)
    .map((y) => (ask.tracks ? { ...y, tracks: y.tracks.filter((t) => !taken.has(t)) } : y));
  const old = yards.find((y) => y.id === id);
  const yard: Yard = {
    id,
    name: ask.name ?? old?.name ?? `Yard ${yards.length + 1}`,
    tracks: ask.tracks ? [...taken].sort((a, b) => a - b) : (old?.tracks ?? []),
    charging: ask.charging ?? old?.charging ?? false,
    cleaning: ask.cleaning ?? old?.cleaning ?? false,
  };
  ch.doc = { ...ch.doc, yards: [...others, yard].filter((y) => y.tracks.length > 0) };
  ch.made = id;
}

/** Purpose: remove a yard. Side effects: sets the change's railway. */
export function removeYardChange(ch: Change, ask: Extract<RailEditAsk, { action: "remove_yard" }>): void {
  if (!ch.doc.yards?.some((y) => y.id === ask.yard)) throw new Error(`the railway has no yard ${ask.yard}`);
  const yards = ch.doc.yards.filter((y) => y.id !== ask.yard);
  ch.doc = { ...ch.doc, yards };
  if (!yards.length) delete ch.doc.yards;
}

/** Purpose: accept one finding with why. Side effects: sets the change's railway. */
export function acceptFindingChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "accept_finding" }>,
): void {
  if (!ask.reason.trim()) throw new Error("say why the finding is accepted");
  if (!findingTarget(ch.doc)(ask.finding)) {
    const what = ask.finding.kind === "switch" ? "switch" : "track";
    throw new Error(`the railway has no ${what} ${ask.finding.track}; nothing was accepted`);
  }
  ch.doc = acceptFinding(ch.doc, ask.finding, ask.reason.trim());
}

/** Purpose: take an accepted finding back. Side effects: sets the change's railway. */
export function withdrawFindingChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "withdraw_finding" }>,
): void {
  ch.doc = withdrawFinding(ch.doc, ask.finding);
}

/** Purpose: accept many findings in one change. Side effects: sets the change's railway. */
export function acceptFindingsChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "accept_findings" }>,
): void {
  // Many findings in one save: one version instead of one for each (Syria, 23 Dec 2026: about 2,000 curves).
  if (!ask.findings.length) throw new Error("give at least one finding to accept");
  const drawn = findingTarget(ch.doc);
  const absent = ask.findings.filter((f) => !drawn(f));
  const named = (what: string, ids: number[]) => {
    const all = [...new Set(ids)];
    if (!all.length) return [];
    return [
      `${what} ${all.slice(0, 20).join(", ")}${all.length > 20 ? ` (and ${all.length - 20} more)` : ""}`,
    ];
  };
  const missing = [
    ...named(
      "track",
      absent.filter((f) => f.kind !== "switch").map((f) => f.track),
    ),
    ...named(
      "switch",
      absent.filter((f) => f.kind === "switch").map((f) => f.track),
    ),
  ];
  if (missing.length) throw new Error(`the railway has no ${missing.join(" or ")}; nothing was accepted`);
  ch.doc = acceptFindings(
    ch.doc,
    ask.findings.map((f) => {
      const reason = f.reason.trim();
      if (!reason) throw new Error("say why each finding is accepted: a reason is empty");
      return { kind: f.kind, track: f.track, x: f.x, y: f.y, reason };
    }),
  );
}

/** Purpose: take existing railways of the project's OSM import over, and join the ends that meet. Side effects: sets the change's railway, the tracks made, the keys skipped and the ends joined. */
export async function takeOverChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "take_over" }>,
): Promise<void> {
  const offer = linesOnOffer(ch.e, ch.doc, ch.osm!.area, ask);
  let lines = offer;
  if (ask.lines?.length) {
    const by = new Map(offer.map((l) => [lineKey(l), l]));
    // Keys no longer on offer (taken over since they were listed) are left out and named in the answer.
    ch.skipped = [...new Set(ask.lines.filter((k) => !by.has(k)))];
    if (ch.skipped.length === new Set(ask.lines).size)
      throw new Error(
        `no line on offer has the key ${ch.skipped.join(", ")}; list_existing_railways gives the keys of the lines the filters keep (lines already taken over are not offered)`,
      );
    lines = [...new Set(ask.lines)].flatMap((k) => (by.has(k) ? [by.get(k)!] : []));
  }
  if (!lines.length)
    throw new Error(
      "no existing railway of the project area is left to take over with these filters (taken-over lines are not offered again)",
    );
  const r = takeOver(
    ch.doc,
    lines,
    ask.mode ?? null,
    new Date().toISOString().slice(0, 10),
    ch.osm!.importId,
  );
  // The switches already drawn are pinned where they are now, from the build the ends are joined on: the lines
  // taken over leave the tracks drawn before as they were, so that build puts these switches where a build of the
  // railway before the change does. A build of its own for the pins was one of four full builds of the Syria
  // railway in each take-over (30 Dec). The switches the take-over made are pinned after the change, as before.
  let taken = r.doc;
  let built: RailView | null = null;
  if (needsPins(ch.doc)) {
    built = ch.e.build(taken, null);
    const drawn = new Set(ch.doc.switches.map((w) => w.id));
    taken = pinSwitches(taken, { ...built, switches: built.switches.filter((w) => drawn.has(w.id)) });
  }
  // Ends that meet become one track, and lines that end on another leave it by a turnout.
  const j = await joinEnds(taken, ch.e, r.ids, built);
  ch.doc = j.doc;
  ch.made = j.ids[0] ?? null;
  ch.madeIds = j.ids;
  ch.joinMade = j.made;
}

/** Purpose: join track ends that meet. Side effects: sets the change's railway, the tracks made and the ends joined. */
export async function joinEndsChange(
  ch: Change,
  ask: Extract<RailEditAsk, { action: "join_ends" }>,
): Promise<void> {
  for (const id of ask.tracks ?? []) track(ch, id);
  const j = await joinEnds(ch.doc, ch.e, ask.tracks?.length ? ask.tracks : null);
  ch.doc = j.doc;
  ch.made = j.ids[0] ?? null;
  if (j.ids.length > 1) ch.madeIds = j.ids;
  ch.joinMade = j.made;
}
