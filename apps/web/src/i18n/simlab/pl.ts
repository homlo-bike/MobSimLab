import { simlabEn } from "./en";

/** pl messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabPl: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Zasymuluj cały system lub jeden okres na serwerze. Konsola pokazuje każdy krok w trakcie działania.",
  "simlab.full": "Pełna symulacja",
  "simlab.period": "Jeden okres",
  "simlab.check.capacity": "Znajdź maksymalną pojemność",
  "simlab.check.ridership": "Szacunki liczby pasażerów",
  "simlab.check.peaks": "Symuluj szczyty uliczne",
  "simlab.check.conflicts": "Zlicz konflikty pojazdów",
  "simlab.run": "Uruchom symulację",
  "simlab.noLines": "Najpierw dodaj linie",
  "simlab.journeyFirst": "Najpierw uruchom pełną symulację.",
  "simlab.step": "Krok {n} z {total}: {step}",
  "simlab.step.calendar": "Dane dnia",
  "simlab.step.movement": "Ruch, {day}",
  "simlab.step.capacity": "Pojemność, {period}",
  "simlab.step.road": "Szczyt uliczny, {peak}",
  "simlab.step.ridership": "Pasażerowie",
  "simlab.step.ferry": "Promy, {period}",
  "simlab.ferry.roundTrip": "Pełny obieg",
  "simlab.ferry.trips": "{n} kursów w okresie",
  "simlab.ferry.vessels": "Statki",
  "simlab.ferry.berthWaits": "Oczekiwanie na stanowisko",
  "simlab.ferry.berthWaitsHint": "na przebieg, łącznie {min} min",
  "simlab.ferry.pierWaits":
    "{pier}: {waits} oczekiwań na przebieg, łącznie {min} min (stanowiska: {berths}).",
  "simlab.ferry.left":
    "Po okresie statki są nadal średnio {min} min spóźnione: postój na krańcach jest za krótki, by nadrobić.",
  "simlab.ferry.method":
    "Każda linia promowa przebiegła {runs} razy z opóźnionymi odjazdami testu kolejowego; odjazd spóźniony o więcej niż {late} liczy się jako spóźniony. Statek czeka przed przystanią, dopóki wszystkie stanowiska są zajęte. Linie dzielące przystań mają każda jej stanowiska.",
  "simlab.ridership.full":
    "{trips} podróży dziennie, w tym {transit} transportem publicznym ({zones} stref).",
  "simlab.ridership.quick":
    "Szybkie oszacowanie: {trips} podróży dziennie, w tym {transit} transportem publicznym ({zones} stref, połączonych dla szybkości).",
  "simlab.ridership.note": "Nie zamodelowano pasażerów: {note}.",
  "simlab.done": "Symulacja zakończona.",
  "simlab.paused": "Symulacja wstrzymana.",
  "simlab.stopped": "Symulacja zatrzymana.",
  "simlab.pause": "Pauza",
  "simlab.resume": "Wznów",
  "simlab.saved": "Zapisane symulacje",
  "simlab.showInTables": "Pokaż w Tabelach",
  "simlab.shownInTables": "Pokazana w Tabelach",
  "simlab.runRecord": "Zapis przebiegu",
  "simlab.none": "Brak zapisanych symulacji.",
  "simlab.tag": "Scenariusz: {name}",
  "simlab.tagHidden":
    "Mapa nie może przełączyć się na scenariusz tej symulacji, {name}: został zarchiwizowany lub usunięty.",
  "simlab.status.paused": "Wstrzymano",
  "simlab.stopFirst": "Najpierw ją zatrzymaj",
  "simlab.replay": "Odtwarzanie",
  "simlab.day": "Dzień",
  "simlab.time": "Czas",
  "simlab.prefs.title": "Symulacja",
};
