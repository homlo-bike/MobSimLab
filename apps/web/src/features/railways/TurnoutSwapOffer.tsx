import { useI18n } from "../../i18n/i18n";
import { useConsoleNotice, useMessageConsole } from "../../shell/messageConsole";
import { RAIL_MODES } from "./modes";
import type { Network, RailMode, RailView, Switch } from "./types";

/** Purpose: the turnouts and crossovers on a track whose element is not `element`. */
export function switchesToSwap(doc: Network, track: number, element: string): Switch[] {
  return doc.switches.filter((w) => w.track === track && w.element !== element);
}

/** Purpose: the drawing with every turnout and crossover on a track made of `element`. */
export function swapTurnouts(doc: Network, track: number, element: string): Network {
  return {
    ...doc,
    switches: doc.switches.map((w) => (w.track === track && w.element !== element ? { ...w, element } : w)),
  };
}

/**
 * Purpose: after the planner changes a track's railway system, offer in the message console to replace the
 * turnouts and crossovers on it with the new system's default turnout. Nothing changes until the planner
 * confirms. Renders nothing.
 * Inputs: the track and the system it was changed to, the drawing and its view, the way to change the drawing,
 * and what to do when the offer is answered.
 */
export function TurnoutSwapOffer({
  track,
  mode,
  doc,
  view,
  setDoc,
  onDone,
}: {
  track: number;
  mode: RailMode;
  doc: Network;
  view: RailView;
  setDoc: (d: Network) => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const { post } = useMessageConsole();
  const source = t("create.rail");
  const tr = doc.tracks.find((x) => x.id === track);
  const now = view.tracks.find((x) => x.id === track)?.mode ?? tr?.mode ?? doc.mode;
  // The view is built again after the change: until it has the new system, there is nothing to offer yet.
  const catalogue = now === mode ? view.modes?.[mode] : undefined;
  const element = catalogue?.params.default_turnout ?? "";
  const count = tr && element ? switchesToSwap(doc, track, element).length : 0;
  const name = tr?.name || t("rail.trackN", { id: track });
  const label = catalogue?.turnouts.find((x) => x.id === element)?.label ?? element;
  const modeKey = RAIL_MODES.find((m) => m.id === mode)?.label;
  const modeName = modeKey ? t(modeKey) : mode;
  useConsoleNotice(
    "rail.turnoutSwap",
    "suggestion",
    source,
    count > 0 ? t("rail.swap.offer", { track: name, mode: modeName, element: label, count }) : null,
    [
      {
        label: t("rail.swap.replace"),
        primary: true,
        run: () => {
          setDoc(swapTurnouts(doc, track, element));
          post("system", source, t("rail.swap.done", { track: name, element: label }));
          onDone();
        },
      },
      { label: t("rail.swap.keep"), run: onDone },
    ],
  );
  return null;
}
