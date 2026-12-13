import type { layoutEn } from "./en";

/** it messages of the reworked project layout; see ./en.ts. */
export const layoutIt: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Modalità racconto",
  "layout.storyExit": "Esci dalla modalità racconto",
  "layout.street.create": "Crea linea",
  "layout.street.close": "Chiudi la linea",
  "layout.rail.split": "Dividi binario",
  "layout.rail.join": "Unisci binari",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Fai clic sul binario selezionato nel punto in cui va tagliato in due.",
  "layout.rail.joined": "I binari sono uniti nel binario {a}.",
  "layout.rail.changeoverOnEnd":
    "Un cambio di sistema va su un’estremità di binario: fai clic sull’estremità di un binario.",
  "layout.setup.latchHint": "Fai clic su strade o incroci per selezionarli; fai di nuovo clic per toglierli.",
  "layout.reg.searchButton": "Cerca",
  "layout.reg.searching": "Ricerca di «{query}»…",
  "layout.acc.osmTitle": "Luoghi da OpenStreetMap",
  "layout.acc.osmHint": "Scegli quali tipi di luogo contano come opportunità.",
  "layout.acc.pointsTitle": "I tuoi punti sulla mappa",
  "layout.acc.pointsHint":
    "Aggiungi luoghi che i dati della mappa non hanno, come una clinica, una scuola o un grande datore di lavoro, con ciò che sono.",
  "layout.acc.addPoint": "Aggiungi un punto di destinazione",
  "layout.acc.placing": "Fai clic sulla mappa dove si trova il luogo (Esc per fermarti)",
  "layout.acc.newPoint": "Nuovo punto di destinazione",
  "layout.acc.category": "Che cos’è",
  "layout.acc.description": "Descrizione",
  "layout.acc.savePoint": "Aggiungi punto",
  "layout.acc.removePoint": "Rimuovi {name}",
  "layout.acc.cat.health": "Salute",
  "layout.acc.cat.education": "Istruzione",
  "layout.acc.cat.work": "Lavoro",
  "layout.acc.cat.shopping": "Acquisti",
  "layout.acc.cat.leisure": "Tempo libero",
  "layout.acc.cat.other": "Altro",
};
