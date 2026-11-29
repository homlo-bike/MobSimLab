import type { MslabMessages } from "./en";

/** .mslab project file messages (it). */
export const mslabIt = {
  "menu.saveMslab": "Salva come file .mslab",
  "home.openMslab": "Apri file .mslab",
  "home.openingMslab": "Apertura del file…",
  "home.openedMslab": "«{name}» aperto come nuovo progetto.",
  "home.leftOut": "Escluso: {list}",
  "mslab.body":
    "Salva disegni, preferenze, scenari e plugin del progetto in un unico file che puoi riaprire in qualsiasi MobSimLab.",
  "mslab.runs": "Includi le simulazioni salvate (il file sarà più grande)",
  "mslab.map":
    "Includi i dati della mappa per il visualizzatore statico: strade, edifici, popolazione e dati del paese dell’area del progetto (file più grande; può richiedere alcuni minuti)",
  "static.empty":
    "Questo sito non ha ancora progetti. Metti i file .mslab nella sua cartella projects ed esegui tools/add-projects.mjs.",
  "mslab.save": "Salva file",
  "savedFiles.title": "File di progetto salvati",
  "savedFiles.intro":
    "Scegli cosa contiene un file .mslab salvato. Un progetto aperto dal file usa subito questi dati. Le dimensioni sono prima della compressione del file.",
  "savedFiles.refresh": "Aggiorna",
  "savedFiles.loadFailed": "Non è stato possibile caricare le dimensioni.",
  "savedFiles.whenSaving": "Creati al salvataggio del file",
  "savedFiles.none": "Ancora nessuno",
  "savedFiles.from": "Da {source}",
  "savedFiles.at": "Ultimo aggiornamento {date}",
  "savedFiles.update": "Aggiorna",
  "savedFiles.updateOf": "Aggiorna {name}",
  "savedFiles.always": "Sempre salvato",
  "savedFiles.later": "Non ancora salvato nei file: arriverà in un aggiornamento successivo",
  "savedFiles.include": "Includi {name} nei file salvati",
  "savedFiles.total": "Salvato nei file ora: {size} prima della compressione",
  "savedFiles.design": "Disegni e impostazioni",
  "savedFiles.vehicles": "Veicoli propri e flotta",
  "savedFiles.processed": "Risultati calcolati (orari, tabelle, GIS, schema)",
  "savedFiles.runs": "Simulazioni e calcoli della domanda (con matrici OD)",
  "savedFiles.comments": "Commenti e discussioni",
  "savedFiles.history": "Cronologia delle modifiche",
  "savedFiles.osm": "Dati OpenStreetMap dell’area del progetto",
  "savedFiles.liveTiles": "Tasselli di mappa scaricati dal vivo dagli strumenti",
  "savedFiles.elevation": "Altimetria",
  "savedFiles.population": "Popolazione",
  "savedFiles.uploads": "I tuoi file caricati di mappa, altimetria e popolazione",
  "savedFiles.facts": "Dati del luogo (paese, festività, clima)",
  "savedFiles.economy": "Dati economici (Banca Mondiale)",
  "savedFiles.otherFetched": "Altri dati scaricati (bici condivise, profondità dell’acqua, luoghi)",
  "savedFiles.viewerMap": "Dati di mappa per il visualizzatore statico",
  "mslab.results": "Includi i risultati calcolati dagli strumenti (il progetto si apre senza ricalcolarli)",
  "mslab.vehicles": "Includi i veicoli propri e la flotta del progetto",
  "mslab.fromPrefs": "Queste scelte partono da Preferenze del progetto → File di progetto salvati.",
  "mslab.comments": "Includi i commenti e le discussioni",
  "mslab.history": "Includi la cronologia dei valori modificati",
  "mslab.fetched":
    "Includi i dati scaricati (tasselli della mappa, altitudine, popolazione, dati su clima ed economia), come scelto nelle preferenze del progetto",
  "mslab.fromFile": "dal file di progetto",
  "missingData.title": "Dati non presenti nel file",
  "missingData.body":
    "«{name}» è stato aperto senza i dati qui sotto. Non viene scaricato nulla finché non lo chiedi. Scarica apre il progetto nel punto in cui avvii lo scaricamento.",
  "missingData.download": "Scarica",
  "missingData.downloadOf": "Scarica {name}",
  "missingData.later": "Non ora",
  "missingData.tooLarge":
    "Il file supera i {max} che questo MobSimLab apre, quindi è stato aperto senza: {list}.",
} satisfies MslabMessages;
