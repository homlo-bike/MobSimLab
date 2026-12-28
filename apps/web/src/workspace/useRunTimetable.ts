import { useCallback, useRef } from "react";
import { activeLanguage, tNow, translatePlural } from "../i18n/i18n";
import { engineErrorText } from "../i18n/engine";
import {
  type RunTimetable,
  planRunTimetable,
  runTimetableKey,
  setRunFailure,
} from "../features/timetables/runTimetable";
import { calculationsCancelled } from "../projects/calcProgress";
import type { Network } from "../features/railways/types";
import { useMessageConsole } from "../shell/messageConsole";
import { calendarFrom } from "./calendar";
import type { PreferencesDoc } from "./preferences";

/**
 * Purpose: what Sim Lab's Run does with the railway's service lines: plan them (as the calculation does, the same
 * plan made once) and save the weekday's trains as the project's timetable, which the journey planner rides and
 * the railway tool shows. How it went is a line in the message console: the trips planned, those that could not
 * run, or why it failed; why it failed also stays for the railway tool (`setRunFailure`), as the console can be
 * off. A cancelled calculation stops it too: the console already says so.
 * Inputs: the railway of the scenario shown, the project's preferences, whether the person may change the
 * project, the timetable saved now, and what saves one (not called when the new one is the same).
 * Output: the action Run calls. Side effects: plans in workers; saves `rail-timetable`; posts to the console.
 */
export function useRunTimetable({
  railway,
  preferences,
  editable,
  saved,
  save,
}: {
  railway: Network | null;
  preferences: PreferencesDoc | null;
  editable: boolean;
  saved: RunTimetable | null;
  save: (timetable: RunTimetable) => void;
}): () => void {
  const { post } = useMessageConsole();
  const latest = useRef({ railway, preferences, editable, saved, save, post });
  latest.current = { railway, preferences, editable, saved, save, post };
  return useCallback(() => {
    const { railway: doc, preferences: prefs, editable: may } = latest.current;
    if (!may || !doc?.lines?.length) return;
    const source = tNow("rail.line.title");
    const drawing = runTimetableKey(doc);
    const fail = (text: string) => {
      setRunFailure({ drawing, text });
      latest.current.post("error", source, text);
    };
    void planRunTimetable(doc, calendarFrom(prefs), prefs?.values).then(
      (made) => {
        const now = latest.current;
        // Another drawing by now: its timetable is the one to save, so this one is not; Run again plans it.
        if (now.railway !== doc) {
          now.post("warning", source, tNow("rail.run.dropped"));
          return;
        }
        if (!made) return fail(tNow("rail.run.noTrack"));
        setRunFailure(null);
        if (JSON.stringify(made) !== JSON.stringify(now.saved)) now.save(made);
        const lines = made.report?.lines ?? [];
        const ran = lines.reduce((n, l) => n + l.trips, 0);
        const lost = lines.reduce((n, l) => n + (l.unplaced?.length ?? 0), 0);
        now.post(
          lost ? "warning" : "tool",
          source,
          tNow(lost ? "rail.run.savedLost" : "rail.run.saved", {
            trips: translatePlural(activeLanguage(), "rail.line.trips", ran),
            lost,
          }),
        );
      },
      (err) => {
        if (calculationsCancelled()) return;
        fail(tNow("rail.run.failed", { error: engineErrorText(err) }));
      },
    );
  }, []);
}
