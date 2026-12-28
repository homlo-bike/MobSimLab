/**
 * English messages for calculated results saved with the project (apps/web/src/projects/SavedResultNotice.tsx):
 * when a result was worked out, whether it is out of date, and recalculating it. Merged into each language's
 * dictionary like the editor messages; every language has its own file next to this one.
 */
export const resultsEn = {
  "results.saved": "Saved with the project.",
  "results.savedAt": "Saved with the project, worked out {when}.",
  "results.stale": "Out of date: something it depends on has changed since it was worked out.",
  "results.staleAt": "Out of date: something it depends on has changed since it was worked out {when}.",
  "results.recalculate": "Recalculate",
  "results.recalculating": "Recalculating…",
  "results.saveFailed": "Could not be saved with the project: {error}",
  "results.noRun":
    "No full simulation of {scenario} yet: ridership comes from the formula estimates until one has run.",
  "results.openSimLab": "Open Sim Lab",
  "results.fromRun": "Ridership from the full simulation of {when}.",
  "results.fromOlderRun": "Ridership from the full simulation of {when}, chosen in Sim Lab (not the newest).",
  "results.changedSinceRun":
    "The project has changed since the full simulation of {when}: run it again in Sim Lab to update the tables.",
  "results.calculating": "Calculating",
  "results.step.railway": "Building the railway",
  "results.step.service": "Planning the weekday service",
  "results.step.timetable": "Planning the timetable: {day}",
  "results.step.timetables": "Planning the timetables",
  "results.step.costs": "Working out the quantities for the costs",
  "results.step.benefits": "Working out the travel times for the benefits",
  "results.timeLeft": "about {time} left",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "Waiting for map data from OpenStreetMap",
  "results.done": "Done",
  "results.staleBar":
    "Tables, costs, timetables and schematic are out of date: the project has changed since they were worked out.",
  "results.notCalculated": "Not calculated yet: nothing has been worked out from this railway.",
  "results.notCalculatedRun":
    "Not calculated yet: nothing has been worked out from this railway. Run in Sim Lab to work it out.",
  "results.staleBarRun":
    "Tables, costs, timetables and schematic are out of date: the project has changed since they were worked out. Run in Sim Lab to update them.",
};

export type ResultsMessages = Record<keyof typeof resultsEn, string>;
