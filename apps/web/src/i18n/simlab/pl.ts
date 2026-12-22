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
  "simlab.none": "Brak zapisanych symulacji.",
  "simlab.status.paused": "Wstrzymano",
  "simlab.stopFirst": "Najpierw ją zatrzymaj",
  "simlab.replay": "Odtwarzanie",
  "simlab.day": "Dzień",
  "simlab.time": "Czas",
  "simlab.prefs.title": "Symulacja",
};
