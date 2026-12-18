import type { VersionHistoryMessages } from "./en";

/** Version history messages (it). */
export const versionHistoryIt = {
  "history.title": "Cronologia delle versioni",
  "history.kept":
    "Ogni salvataggio viene conservato: tutti quelli delle ultime 24 ore, poi uno all'ora per una settimana, poi uno al giorno per 90 giorni.",
  "history.part": "Parte",
  "history.version": "Versione {n}",
  "history.current": "Attuale",
  "history.agent": "{name} (agente)",
  "history.stations": "Stazioni: {n}",
  "history.tracks": "Binari: {n}",
  "history.km": "Km di binario: {n}",
  "history.lines": "Linee: {n}",
  "history.restoredFrom": "Ripristinata dalla versione {n}",
  "history.preview": "Vedi sulla mappa",
  "history.restore": "Ripristina",
  "history.restored": "La versione {n} è stata ripristinata come versione {m}.",
  "history.clash": "Qualcuno ha appena salvato questa parte. Riprova.",
  "history.unsaved": "Le ultime modifiche sono ancora in salvataggio. Riprova tra un momento.",
  "history.empty": "Nessuna versione conservata finora.",
  "history.more": "Mostra versioni precedenti",
  "history.previewing": "La versione {n} del {when} è mostrata in viola sulla mappa. Il progetto non cambia.",
  "history.back": "Torna alla cronologia",
  "history.closePreview": "Chiudi anteprima",
  "history.bigRemoval":
    "Questa modifica rimuove {removed} delle {total} stazioni, binari e scambi della ferrovia. Non viene salvata finché non scegli.",
  "history.saveAnyway": "Salva comunque",
  "history.deleteOlder": "Elimina versioni precedenti",
  "history.deleteOlderAsk":
    "Eliminare tutte le versioni tranne quella attuale? L'operazione non può essere annullata.",
  "history.deletedOlder": "{n} versioni precedenti sono state eliminate.",
} satisfies VersionHistoryMessages;
