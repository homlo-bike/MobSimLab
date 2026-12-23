import type { SaveStatusMessages } from "./en";

/** Save symbol messages (it). */
export const saveStatusIt = {
  "save.savedAt": "Salvato alle {time}",
  "save.notSaved": "Non salvato",
  "save.notSavedYet": "Non ancora salvato",
  "save.noConnection": "Nessuna connessione",
  "save.noServer": "Nessuna connessione al server.",
  "save.deviceOfflineShort": "Dispositivo offline",
  "save.deviceOffline": "Questo dispositivo è offline.",
  "save.reconnecting": "Riconnessione…",
  "save.connected": "Connesso",
  "save.conflictShort": "Conflitto di salvataggio",
  "save.kept.one": "{count} disegno resta su questo dispositivo finché non viene salvato.",
  "save.kept.other": "{count} disegni restano su questo dispositivo finché non vengono salvati.",
  "save.notKept.one":
    "{count} disegno non è conservato su questo dispositivo: tieni aperta la pagina finché non viene salvato.",
  "save.notKept.other":
    "{count} disegni non sono conservati su questo dispositivo: tieni aperta la pagina finché non vengono salvati.",
  "save.discarded": "Modifiche scartate (Prendi la loro)",
  "save.bringBack": "Recupera: {drawing} ({time})",
  "save.details": "Salvataggio e connessione",
  "save.connection": "Connessione",
  "save.changes": "Modifiche",
} satisfies SaveStatusMessages;
