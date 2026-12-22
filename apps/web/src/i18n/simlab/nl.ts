import { simlabEn } from "./en";

/** nl messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabNl: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Simuleer het hele systeem, of één periode, op de server. De console toont elke stap terwijl die loopt.",
  "simlab.full": "Volledige simulatie",
  "simlab.period": "Eén periode",
  "simlab.check.capacity": "Maximale capaciteit zoeken",
  "simlab.check.ridership": "Reizigersschattingen",
  "simlab.check.peaks": "Straatpieken simuleren",
  "simlab.check.conflicts": "Voertuigconflicten tellen",
  "simlab.run": "Simulatie starten",
  "simlab.noLines": "Voeg eerst lijnen toe",
  "simlab.journeyFirst": "Start eerst een volledige simulatie.",
  "simlab.step": "Stap {n} van {total}: {step}",
  "simlab.step.calendar": "Dagcijfers",
  "simlab.step.movement": "Beweging, {day}",
  "simlab.step.capacity": "Capaciteit, {period}",
  "simlab.step.road": "Straatpiek, {peak}",
  "simlab.step.ridership": "Reizigers",
  "simlab.ridership.full":
    "{trips} verplaatsingen per dag, waarvan {transit} met het openbaar vervoer ({zones} zones).",
  "simlab.ridership.quick":
    "Snelle schatting: {trips} verplaatsingen per dag, waarvan {transit} met het openbaar vervoer ({zones} zones, samengevoegd voor snelheid).",
  "simlab.ridership.note": "Reizigers niet gemodelleerd: {note}.",
  "simlab.done": "Simulatie voltooid.",
  "simlab.paused": "Simulatie gepauzeerd.",
  "simlab.stopped": "Simulatie gestopt.",
  "simlab.pause": "Pauze",
  "simlab.resume": "Hervatten",
  "simlab.saved": "Opgeslagen simulaties",
  "simlab.none": "Nog geen opgeslagen simulaties.",
  "simlab.status.paused": "Gepauzeerd",
  "simlab.stopFirst": "Stop eerst",
  "simlab.replay": "Afspelen",
  "simlab.day": "Dag",
  "simlab.time": "Tijd",
  "simlab.prefs.title": "Simulatie",
};
