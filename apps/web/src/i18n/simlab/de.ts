import { simlabEn } from "./en";

/** de messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabDe: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Das ganze System oder einen Zeitraum auf dem Server simulieren. Die Konsole zeigt jeden Schritt beim Ablauf.",
  "simlab.full": "Volle Simulation",
  "simlab.period": "Ein Zeitraum",
  "simlab.check.capacity": "Maximale Kapazität ermitteln",
  "simlab.check.ridership": "Fahrgastschätzungen",
  "simlab.check.peaks": "Straßenspitzen simulieren",
  "simlab.check.conflicts": "Fahrzeugkonflikte zählen",
  "simlab.run": "Simulation starten",
  "simlab.noLines": "Zuerst Linien anlegen",
  "simlab.journeyFirst": "Zuerst eine volle Simulation starten.",
  "simlab.step": "Schritt {n} von {total}: {step}",
  "simlab.step.calendar": "Tageszahlen",
  "simlab.step.movement": "Bewegung, {day}",
  "simlab.step.capacity": "Kapazität, {period}",
  "simlab.step.road": "Straßenspitze, {peak}",
  "simlab.done": "Simulation abgeschlossen.",
  "simlab.paused": "Simulation pausiert.",
  "simlab.stopped": "Simulation gestoppt.",
  "simlab.pause": "Pause",
  "simlab.resume": "Fortsetzen",
  "simlab.saved": "Gespeicherte Simulationen",
  "simlab.none": "Noch keine gespeicherten Simulationen.",
  "simlab.status.paused": "Pausiert",
  "simlab.stopFirst": "Zuerst stoppen",
  "simlab.replay": "Wiedergabe",
  "simlab.day": "Tag",
  "simlab.time": "Zeit",
  "simlab.prefs.title": "Simulation",
};
