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
  "simlab.step.ferry": "Veerboten, {period}",
  "simlab.ferry.roundTrip": "Omloop",
  "simlab.ferry.trips": "{n} ritten in de periode",
  "simlab.ferry.vessels": "Schepen",
  "simlab.ferry.berthWaits": "Wachten op ligplaats",
  "simlab.ferry.berthWaitsHint": "per run, {min} min in totaal",
  "simlab.ferry.pierWaits":
    "{pier}: {waits} keer wachten per run, {min} min in totaal (ligplaatsen: {berths}).",
  "simlab.ferry.left":
    "Na de periode zijn de schepen gemiddeld nog {min} min te laat: de keertijd is te kort om in te lopen.",
  "simlab.ferry.method":
    "Elke veerlijn liep {runs} keer met de te late vertrekken van de spoortest; een vertrek meer dan {late} te laat telt als te laat. Een schip wacht voor de steiger zolang alle ligplaatsen bezet zijn. Lijnen die een steiger delen, hebben elk de ligplaatsen daarvan.",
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
  "simlab.showInTables": "Tonen in Tabellen",
  "simlab.shownInTables": "Getoond in Tabellen",
  "simlab.runRecord": "Runverslag",
  "simlab.none": "Nog geen opgeslagen simulaties.",
  "simlab.tag": "Scenario: {name}",
  "simlab.tagHidden":
    "De kaart kan niet naar het scenario van deze run, {name}, wisselen: het is gearchiveerd of verwijderd.",
  "simlab.status.paused": "Gepauzeerd",
  "simlab.stopFirst": "Stop eerst",
  "simlab.replay": "Afspelen",
  "simlab.day": "Dag",
  "simlab.time": "Tijd",
  "simlab.prefs.title": "Simulatie",
};
