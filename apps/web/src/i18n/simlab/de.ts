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
  "simlab.step.ridership": "Fahrgastzahlen",
  "simlab.step.ferry": "Fähren, {period}",
  "simlab.ferry.roundTrip": "Umlauf",
  "simlab.ferry.trips": "{n} Fahrten im Zeitraum",
  "simlab.ferry.vessels": "Schiffe",
  "simlab.ferry.berthWaits": "Wartezeiten am Liegeplatz",
  "simlab.ferry.berthWaitsHint": "pro Lauf, insgesamt {min} min",
  "simlab.ferry.pierWaits":
    "{pier}: {waits} Wartefälle pro Lauf, insgesamt {min} min (Liegeplätze: {berths}).",
  "simlab.ferry.left":
    "Nach dem Zeitraum sind die Schiffe im Schnitt noch {min} min verspätet: Die Wendezeit reicht nicht zum Aufholen.",
  "simlab.ferry.method":
    "Jede Fährlinie lief {runs}-mal mit den verspäteten Abfahrten des Bahntests; eine Abfahrt mehr als {late} nach Plan gilt als verspätet. Ein Schiff wartet vor dem Anleger, solange alle Liegeplätze belegt sind. Linien mit gemeinsamem Anleger haben jeweils dessen Liegeplätze.",
  "simlab.ridership.full": "{trips} Wege am Tag, davon {transit} mit dem ÖPNV ({zones} Zonen).",
  "simlab.ridership.quick":
    "Schnelle Schätzung: {trips} Wege am Tag, davon {transit} mit dem ÖPNV ({zones} Zonen, für mehr Tempo zusammengefasst).",
  "simlab.ridership.note": "Fahrgastzahlen nicht modelliert: {note}.",
  "simlab.done": "Simulation abgeschlossen.",
  "simlab.paused": "Simulation pausiert.",
  "simlab.stopped": "Simulation gestoppt.",
  "simlab.pause": "Pause",
  "simlab.resume": "Fortsetzen",
  "simlab.saved": "Gespeicherte Simulationen",
  "simlab.showInTables": "In Tabellen zeigen",
  "simlab.shownInTables": "In Tabellen gezeigt",
  "simlab.runRecord": "Laufprotokoll",
  "simlab.none": "Noch keine gespeicherten Simulationen.",
  "simlab.tag": "Szenario: {name}",
  "simlab.tagHidden":
    "Die Karte kann nicht zum Szenario dieses Laufs wechseln, {name}: Es wurde archiviert oder gelöscht.",
  "simlab.status.paused": "Pausiert",
  "simlab.stopFirst": "Zuerst stoppen",
  "simlab.replay": "Wiedergabe",
  "simlab.day": "Tag",
  "simlab.time": "Zeit",
  "simlab.prefs.title": "Simulation",
};
