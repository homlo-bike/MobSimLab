/**
 * Clicks on the replay map: a click on a vehicle or a station opens its pop-up and rings it on the map, a click
 * on several vehicles asks which one, and ×, Esc or a click on empty map closes it. The stations come from the
 * project's network (`replayNetwork.ts`); what the pop-up shows of each goes in its body (a station's:
 * StationCard.tsx). The cards read the replay with its stops named by the network and grouped into its stations
 * (`replayStops.ts`), worked out once per replay and network.
 */
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useI18n } from "../../i18n/i18n";
import type { LonLat } from "../street-lines/types";
import type { VehicleVisuals } from "../../workspace/preferences";
import type { ReplayDeck } from "./replayDeck";
import { ReplayNetwork, type ReplayStation, useReplayStations } from "./replayNetwork";
import { clickOutcome, type ReplaySelection } from "./replayPick";
import { ReplayPopup } from "./ReplayPopup";
import { useReplayPassengers } from "./replayRiders";
import { withNetworkStops, withStations } from "./replayStops";
import { StationCard } from "./StationCard";
import type { Replay } from "./types";
import { VehicleCard } from "./VehicleCard";

const NO_STREET_LINES: never[] = [];

/** How a vehicle or station is named in its pop-up and in the list to choose from. */
interface Named {
  kind: ReplaySelection["kind"];
  name: string;
  color?: string;
}

/** Purpose: the name (line and number, or the station's) and colour of a vehicle or station; null when unknown. */
export function nameOf(replay: Replay, stations: readonly ReplayStation[], s: ReplaySelection): Named | null {
  if (s.kind === "station") {
    const st = stations.find((x) => x.id === s.id);
    return st ? { kind: "station", name: st.name } : null;
  }
  const v = replay.vehicles.find((x) => x.id === s.id);
  if (!v) return null;
  const line = replay.lines.find((l) => l.index === v.line);
  return {
    kind: "vehicle",
    name: `${line?.name ?? ""} ${v.number}`.trim(),
    ...(line ? { color: line.color } : {}),
  };
}

export function ReplayPicks({
  deck,
  map,
  replay: raw,
  visuals,
}: {
  deck: ReplayDeck;
  map: MapLibreMap;
  replay: Replay;
  /** The project's punctuality bands and colours, for the delays the cards show. */
  visuals: VehicleVisuals;
}) {
  const { t } = useI18n();
  const stations = useReplayStations();
  const { timetable, sameNameM, streetLines = NO_STREET_LINES } = useContext(ReplayNetwork);
  // The replay as the cards read it: road run stops renamed to the network's ids, each stop with its station.
  const replay = useMemo(
    () => withStations(withNetworkStops(raw, streetLines), timetable, sameNameM),
    [raw, streetLines, timetable, sameNameM],
  );
  // The riders on board and the stations' daily passengers, worked out once the replay opens (replayRiders.ts).
  const passengers = useReplayPassengers(replay);
  const [selection, setSelection] = useState<ReplaySelection | null>(null);
  const [choosing, setChoosing] = useState<{ choices: ReplaySelection[]; at: LonLat } | null>(null);

  useEffect(() => deck.setStations(stations), [deck, stations]);
  // Rung on the map before the card renders, so the card finds where it goes the first time it opens (and can
  // take the keyboard focus, which a card not yet placed and still hidden cannot).
  const choose = useCallback(
    (s: ReplaySelection | null) => {
      deck.select(s);
      setSelection(s);
    },
    [deck],
  );
  useEffect(() => () => deck.select(null), [deck]);

  const close = useCallback(
    (refocus: boolean) => {
      choose(null);
      setChoosing(null);
      // Back to the map, where the keyboard was before the pop-up took it.
      if (refocus) map.getCanvas?.()?.focus({ preventScroll: true });
    },
    [map, choose],
  );

  useEffect(() => {
    deck.onPick = (hits, point) => {
      const o = clickOutcome(hits);
      if (o.kind === "select") {
        setChoosing(null);
        choose(o.selection);
      } else if (o.kind === "choose") {
        choose(null);
        setChoosing({ choices: o.choices, at: map.unproject([point.x, point.y]).toArray() as LonLat });
      } else close(false);
    };
    return () => {
      deck.onPick = null;
    };
  }, [deck, map, close, choose]);

  const open = selection !== null || choosing !== null;
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Only an Esc meant for the pop-up or the map: not one typed in the side panel or closing a dialog.
      const at = document.activeElement;
      const inPopup = Boolean(at?.closest?.("[data-replay-popup]"));
      const onMap = at === document.body || at === null || map.getContainer().contains(at);
      if (!inPopup && !onMap) return;
      e.preventDefault();
      close(inPopup);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, close, map]);

  const subscribe = useCallback((place: () => void) => deck.onDraw(place), [deck]);
  const kindText = (k: Named["kind"]) =>
    k === "vehicle" ? t("road.replay.pick.vehicle") : t("road.replay.pick.station");
  const named = useMemo(
    () => (selection ? nameOf(replay, stations, selection) : null),
    [replay, stations, selection],
  );

  const vehicleLine =
    selection?.kind === "vehicle" ? replay.vehicles.find((v) => v.id === selection.id)?.line : undefined;
  const station = selection?.kind === "station" ? stations.find((x) => x.id === selection.id) : undefined;
  if (selection && named)
    return (
      <ReplayPopup
        map={map}
        locate={() => deck.selectedAt()}
        subscribe={subscribe}
        kicker={kindText(named.kind)}
        title={named.name}
        {...(named.color ? { swatch: named.color } : {})}
        onClose={() => close(true)}
      >
        {station && (
          <StationCard
            deck={deck}
            replay={replay}
            station={station}
            visuals={visuals}
            {...(passengers ? { passengers } : {})}
          />
        )}
        {selection.kind === "vehicle" && (
          <VehicleCard
            key={selection.id}
            replay={replay}
            deck={deck}
            map={map}
            id={selection.id}
            visuals={visuals}
            {...(passengers && vehicleLine !== undefined ? { riders: passengers.ridersOf(vehicleLine) } : {})}
          />
        )}
      </ReplayPopup>
    );
  if (choosing)
    return (
      <ReplayPopup
        map={map}
        locate={() => choosing.at}
        title={t("road.replay.pick.choose")}
        onClose={() => close(true)}
      >
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {choosing.choices.map((c) => {
            const n = nameOf(replay, stations, c);
            if (!n) return null;
            return (
              <li key={`${c.kind}:${c.id}`}>
                <button
                  type="button"
                  className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-slate-900"
                  onClick={() => {
                    setChoosing(null);
                    choose(c);
                  }}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-block h-3 w-3 shrink-0 border border-white shadow-[0_0_0_1px_rgba(15,23,42,.25)] ${n.kind === "station" ? "rounded-sm bg-white" : "rounded-full"}`}
                    style={n.color ? { background: n.color } : undefined}
                  />
                  <span className="min-w-0 flex-1 font-semibold break-words">{n.name}</span>
                  <span className="shrink-0 text-xs text-slate-600">{kindText(n.kind)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </ReplayPopup>
    );
  return null;
}
