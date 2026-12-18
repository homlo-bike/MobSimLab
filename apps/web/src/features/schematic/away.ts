/**
 * The schematic layout worked out away from the page: a network of thousands of stations takes seconds to lay out,
 * and on the page that froze the Schematic tab on opening it and again after every station dragged. It runs in
 * the server's engines (its own engine, layout.worker.ts), or in a worker of the page in the static viewer; where
 * there are no workers (the tests) it runs on the page as before. A layout kept for the page or saved with the
 * project shows at once.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { canRunAway } from "../../shell/awayCalls";
import { idleEngine } from "../../shell/idleEngine";
import type { LonLat } from "../street-lines/types";
import {
  groundLayout,
  keepLayout,
  knownLayout,
  layout,
  type LayoutAsk,
  layoutKey,
  type LayoutResult,
  type Pt,
} from "./layout";
import { routeOf } from "./corridors";
import type { SchematicNetwork } from "./lines";

const callLayout = idleEngine(
  "schematic",
  () => new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" }),
  "the schematic layout on the server stopped",
  "schematic",
);

/**
 * Purpose: one layout in its engine (`idleEngine`). Only what the layout reads goes: the stations' keys and
 * places and the lines' routes, not their drawn paths (megabytes on a city network).
 */
export function layoutAway(ask: LayoutAsk): Promise<LayoutResult> {
  const net = {
    stations: ask.net.stations.map((s) => ({ key: s.key, lonlat: s.lonlat })),
    lines: ask.net.lines.map((l) => ({ stops: routeOf(l) })),
  } as unknown as SchematicNetwork;
  return callLayout<string>("layout", JSON.stringify({ ...ask, net })).then(
    (text) => JSON.parse(text) as LayoutResult,
  );
}

/** A layout to show, and whether it is the one asked for. */
export interface LayoutState {
  laid: LayoutResult;
  /** The layout asked for is being worked out: `laid` is the one before (or the stations on the ground). */
  busy: boolean;
  /** Why the layout asked for could not be worked out, or null. */
  failed: unknown;
}

/**
 * Purpose: the layout of a network (as `layout`), worked out away from the page. While a new one is worked out,
 * the one before stays shown with the pinned stations moved to their pins (a dragged station stays where it was
 * dropped); when the stations changed since, they show on the ground until it comes. Changes made meanwhile are
 * worked out once it is done, the latest only; a call that fails is tried once more in a new engine.
 */
export function useLayout(
  net: SchematicNetwork,
  origin: LonLat,
  pins: Readonly<Record<string, Pt>>,
  straighten: boolean,
  longRun: number,
  base: Readonly<Record<string, LonLat>> | null,
): LayoutState {
  const [ox, oy] = origin;
  const ask = useMemo<LayoutAsk>(
    () => ({ net, origin: [ox, oy], pins, straighten, longRun, base }),
    [net, ox, oy, pins, straighten, longRun, base],
  );
  // LOOM's places are only scaled and moved into the diagram: quick, so on the page.
  const away = canRunAway() && !base;
  const key = useMemo(() => (away ? layoutKey(ask) : ""), [away, ask]);
  const here = useMemo(
    () =>
      away ? knownLayout(key) : layout(ask.net, ask.origin, ask.pins, ask.straighten, ask.longRun, ask.base),
    [away, key, ask],
  );
  const [done, setDone] = useState<{ key: string; stations: string; laid: LayoutResult } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const latest = useRef<{ key: string; ask: LayoutAsk } | null>(null);
  const out = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const needed = away && !here;
  useEffect(() => {
    if (!needed) {
      latest.current = null;
      setFailed(null);
      return;
    }
    // The same layout asked again (an equal network made anew): the call out already brings it.
    if (latest.current?.key === key && out.current) return;
    latest.current = { key, ask };
    const send = (tries: number) => {
      const now = latest.current;
      if (!now || out.current) return;
      out.current = true;
      setFailed(null);
      let retry = false;
      layoutAway(now.ask)
        .then(
          (laid) => {
            // Kept even when something changed meanwhile: dragging back brings it at once.
            keepLayout(now.key, laid);
            if (!live.current || latest.current?.key !== now.key) return;
            setDone({ key: now.key, stations: stationKeys(now.ask.net), laid });
            setFailed(null);
          },
          (e: unknown) => {
            if (!live.current || latest.current?.key !== now.key) return;
            if (tries > 0) retry = true;
            else setFailed(e);
          },
        )
        .finally(() => {
          out.current = false;
          if (!live.current) return;
          if (retry) send(tries - 1);
          else if (latest.current && latest.current.key !== now.key) send(1);
        });
    };
    send(1);
  }, [needed, key, ask]);
  const stations = useMemo(() => stationKeys(net), [net]);
  const interim = useMemo(() => {
    if (here || done?.key === key) return null;
    if (done && done.stations === stations)
      return {
        unit: done.laid.unit,
        pos: net.stations.map((s, i): Pt => {
          const p = pins[s.key] ?? done.laid.pos[i]!;
          return [p[0], p[1]];
        }),
      };
    return groundLayout(ask);
  }, [here, done, key, stations, net, pins, ask]);
  const laid = here ?? interim ?? done!.laid;
  const stuck = needed ? failed : null;
  return { laid, busy: needed && done?.key !== key && !stuck, failed: stuck };
}

/** Purpose: the stations of a network as one text, to tell whether a layout's positions still fit them. */
const stationKeys = (net: SchematicNetwork) => JSON.stringify(net.stations.map((s) => s.key));
