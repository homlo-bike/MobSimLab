/**
 * English messages of the Sim Lab's Test tab: one simulation that runs the whole system, or one period, on the
 * server, with its optional checks, its steps in the console, the saved simulations and their replay. Merged
 * into each language's dictionary; every language has its own file next to this one.
 */
export const simlabEn = {
  "simlab.intro":
    "Run the whole system, or one period, on the server. The console shows each step as it runs.",
  "simlab.full": "Full simulation",
  "simlab.period": "One period",
  "simlab.check.capacity": "Find maximum capacity",
  "simlab.check.ridership": "Ridership estimates",
  "simlab.check.peaks": "Simulate street peaks",
  "simlab.check.conflicts": "Count vehicle conflicts",
  "simlab.run": "Run simulation",
  "simlab.noLines": "Add lines first",
  "simlab.journeyFirst": "Run a full simulation first.",
  "simlab.step": "Step {n} of {total}: {step}",
  "simlab.step.calendar": "Day figures",
  "simlab.step.movement": "Movement, {day}",
  "simlab.step.capacity": "Capacity, {period}",
  "simlab.step.road": "Street peak, {peak}",
  "simlab.step.ridership": "Ridership",
  "simlab.ridership.full": "{trips} trips a day, {transit} of them by public transport ({zones} zones).",
  "simlab.ridership.quick":
    "Quick estimate: {trips} trips a day, {transit} of them by public transport ({zones} zones, grouped to run faster).",
  "simlab.ridership.note": "Ridership was not modelled: {note}.",
  "simlab.done": "Simulation complete.",
  "simlab.paused": "Simulation paused.",
  "simlab.stopped": "Simulation stopped.",
  "simlab.pause": "Pause",
  "simlab.resume": "Resume",
  "simlab.saved": "Saved simulations",
  "simlab.none": "No saved simulations yet.",
  "simlab.status.paused": "Paused",
  "simlab.stopFirst": "Stop it first",
  "simlab.replay": "Replay",
  "simlab.day": "Day",
  "simlab.time": "Time",
  "simlab.prefs.title": "Simulation",
} as const;
