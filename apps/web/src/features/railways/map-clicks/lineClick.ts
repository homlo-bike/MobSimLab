import type { MapMouseEvent } from "maplibre-gl";
import { tNow } from "../../../i18n/i18n";
import { engineErrorText, engineTextNow } from "../../../i18n/engine";
import { stationAt } from "../editorDom";
import type { RailEditorEngine } from "../editorEngine";
import { updateLine } from "../serviceLines";
import type { ClickContext, ClickState } from "./context";

/**
 * Purpose: a click with the "Create service line" tool: a click on a station adds it as the line's next stop, if
 * trains can get there from the last one. Side effects: changes the drawing, or says why not.
 */
export function lineClick(c: ClickContext, ev: MapMouseEvent, s: ClickState, e: RailEditorEngine): void {
  const { map, engine, say, setDoc, setNote } = c;
  // Creating a service line: each click on a station adds the next stop, if trains can get there.
  const pickLine = s.tool === "line" && s.picking ? s.doc.lines?.find((l) => l.id === s.picking) : null;
  if (!pickLine) return;
  const station = stationAt(map, ev.point, s.doc, s.view);
  if (station === null) return say(tNow("rail.pick.clickStation"));
  const name = s.doc.stations.find((x) => x.id === station)?.name ?? tNow("rail.pick.thisStation");
  const last = pickLine.stations[pickLine.stations.length - 1];
  if (last === station) return say(tNow("rail.pick.lastAlready", { name }));
  if (pickLine.stations.includes(station)) return say(tNow("rail.pick.already", { name }));
  const add = () => {
    setDoc(
      (d) =>
        d &&
        updateLine(d, pickLine.id, (l) =>
          // A second click while the engine was still checking the first.
          l.stations[l.stations.length - 1] === station ? l : { ...l, stations: [...l.stations, station] },
        ),
    );
    setNote(
      pickLine.stations.length === 0 ? tNow("rail.pick.first", { name }) : tNow("rail.pick.added", { name }),
      "tool",
    );
  };
  if (last === undefined) return add();
  // The engine says whether trains can get there from the last stop.
  void e.reachable(last, station).then(
    (reach) => {
      if (engine.current !== e) return;
      if (!reach.ok)
        return say(
          reach.reason
            ? engineTextNow({ text: reach.reason, msg: reach.reason_msg })
            : tNow("rail.pick.unreachable", { name }),
        );
      add();
    },
    (err: unknown) => say(engineErrorText(err), "error"),
  );
}
