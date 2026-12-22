import { simlabEn } from "./en";

/** it messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabIt: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Simula l’intero sistema, o un periodo, sul server. La console mostra ogni passo mentre procede.",
  "simlab.full": "Simulazione completa",
  "simlab.period": "Un periodo",
  "simlab.check.capacity": "Trova la capacità massima",
  "simlab.check.ridership": "Stime dei passeggeri",
  "simlab.check.peaks": "Simula le punte stradali",
  "simlab.check.conflicts": "Conta i conflitti tra veicoli",
  "simlab.run": "Avvia simulazione",
  "simlab.noLines": "Aggiungi prima delle linee",
  "simlab.journeyFirst": "Avvia prima una simulazione completa.",
  "simlab.step": "Passo {n} di {total}: {step}",
  "simlab.step.calendar": "Cifre del giorno",
  "simlab.step.movement": "Movimento, {day}",
  "simlab.step.capacity": "Capacità, {period}",
  "simlab.step.road": "Punta stradale, {peak}",
  "simlab.step.ridership": "Passeggeri",
  "simlab.ridership.full":
    "{trips} spostamenti al giorno, di cui {transit} con il trasporto pubblico ({zones} zone).",
  "simlab.ridership.quick":
    "Stima rapida: {trips} spostamenti al giorno, di cui {transit} con il trasporto pubblico ({zones} zone, raggruppate per fare prima).",
  "simlab.ridership.note": "Passeggeri non modellati: {note}.",
  "simlab.done": "Simulazione completata.",
  "simlab.paused": "Simulazione in pausa.",
  "simlab.stopped": "Simulazione interrotta.",
  "simlab.pause": "Pausa",
  "simlab.resume": "Riprendi",
  "simlab.saved": "Simulazioni salvate",
  "simlab.none": "Ancora nessuna simulazione salvata.",
  "simlab.status.paused": "In pausa",
  "simlab.stopFirst": "Interrompila prima",
  "simlab.replay": "Riproduzione",
  "simlab.day": "Giorno",
  "simlab.time": "Ora",
  "simlab.prefs.title": "Simulazione",
};
