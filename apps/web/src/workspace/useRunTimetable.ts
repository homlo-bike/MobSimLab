import { useCallback, useRef } from "react";
import { tNow } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import { type RunTimetable, planRunTimetable } from "../features/timetables/runTimetable";
import type { Network } from "../features/railways/types";
import { useMessageConsole } from "../shell/messageConsole";
import { calendarFrom } from "./calendar";
import type { PreferencesDoc } from "./preferences";

/**
 * Purpose: what Sim Lab's Run does with the railway's service lines: plan them (as the calculation does, the same
 * plan made once) and save the weekday's trains as the project's timetable, which the journey planner rides and
 * the railway tool shows. How it went is a line in the message console: the trips planned, those that could not
 * run, or why it failed.
 * Inputs: the railway of the scenario shown, the project's preferences, whether the person may change the
 * project, and what saves the timetable.
 * Output: the action Run calls. Side effects: plans in workers; saves `rail-timetable`; posts to the console.
 */
export function useRunTimetable({
  railway,
  preferences,
  editable,
  save,
}: {
  railway: Network | null;
  preferences: PreferencesDoc | null;
  editable: boolean;
  save: (timetable: RunTimetable) => void;
}): () => void {
  const { post } = useMessageConsole();
  const latest = useRef({ railway, preferences, editable, save, post });
  latest.current = { railway, preferences, editable, save, post };
  return useCallback(() => {
    const { railway: doc, preferences: prefs, editable: may } = latest.current;
    if (!may || !doc?.lines?.length) return;
    const source = tNow("rail.line.title");
    void planRunTimetable(doc, calendarFrom(prefs), prefs?.values).then(
      (made) => {
        // Another drawing by now: a later Run plans that one.
        if (!made || latest.current.railway !== doc) return;
        latest.current.save(made);
        const lines = made.report?.lines ?? [];
        const ran = lines.reduce((n, l) => n + l.trips, 0);
        const lost = lines.reduce((n, l) => n + (l.unplaced?.length ?? 0), 0);
        latest.current.post(
          lost ? "warning" : "tool",
          source,
          tNow(lost ? "rail.run.savedLost" : "rail.run.saved", { trips: ran, lost }),
        );
      },
      (err) => latest.current.post("error", source, tNow("rail.run.failed", { error: engineErrorText(err) })),
    );
  }, []);
}
