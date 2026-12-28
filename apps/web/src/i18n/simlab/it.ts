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
  "simlab.step.ferry": "Traghetti, {period}",
  "simlab.ferry.roundTrip": "Giro completo",
  "simlab.ferry.trips": "{n} corse nel periodo",
  "simlab.ferry.vessels": "Navi",
  "simlab.ferry.berthWaits": "Attese all’ormeggio",
  "simlab.ferry.berthWaitsHint": "per prova, {min} min in tutto",
  "simlab.ferry.pierWaits": "{pier}: {waits} attese per prova, {min} min in tutto (ormeggi: {berths}).",
  "simlab.ferry.left":
    "Dopo il periodo le navi sono ancora in ritardo di {min} min in media: la sosta ai capolinea è troppo breve per recuperare.",
  "simlab.ferry.method":
    "Ogni linea di traghetto è stata eseguita {runs} volte con le partenze in ritardo della prova ferroviaria; una partenza con più di {late} di ritardo conta come in ritardo. Una nave attende al largo finché tutti gli ormeggi del pontile sono occupati. Le linee che condividono un pontile ne hanno ciascuna gli ormeggi.",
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
  "simlab.showInTables": "Mostra in Tabelle",
  "simlab.shownInTables": "Mostrata in Tabelle",
  "simlab.runRecord": "Scheda esecuzione",
  "simlab.none": "Ancora nessuna simulazione salvata.",
  "simlab.tag": "Scenario: {name}",
  "simlab.tagHidden":
    "La mappa non può passare allo scenario di questa simulazione, {name}: è stato archiviato o eliminato.",
  "simlab.status.paused": "In pausa",
  "simlab.stopFirst": "Interrompila prima",
  "simlab.replay": "Riproduzione",
  "simlab.day": "Giorno",
  "simlab.time": "Ora",
  "simlab.prefs.title": "Simulazione",
};
