import type { SaveStatusMessages } from "./en";

/** Save symbol messages (de). */
export const saveStatusDe = {
  "save.savedAt": "Gespeichert um {time}",
  "save.notSaved": "Nicht gespeichert",
  "save.notSavedYet": "Noch nicht gespeichert",
  "save.noConnection": "Keine Verbindung",
  "save.noServer": "Keine Verbindung zum Server.",
  "save.deviceOfflineShort": "Gerät offline",
  "save.deviceOffline": "Dieses Gerät ist offline.",
  "save.reconnecting": "Verbindung wird hergestellt…",
  "save.connected": "Verbunden",
  "save.conflictShort": "Speicherkonflikt",
  "save.kept.one": "{count} Zeichnung bleibt auf diesem Gerät, bis sie gespeichert ist.",
  "save.kept.other": "{count} Zeichnungen bleiben auf diesem Gerät, bis sie gespeichert sind.",
  "save.notKept.one":
    "{count} Zeichnung wird nicht auf diesem Gerät gehalten: Lassen Sie die Seite offen, bis sie gespeichert ist.",
  "save.notKept.other":
    "{count} Zeichnungen werden nicht auf diesem Gerät gehalten: Lassen Sie die Seite offen, bis sie gespeichert sind.",
  "save.discarded": "Verworfene Änderungen (Die andere übernehmen)",
  "save.bringBack": "Zurückholen: {drawing} ({time})",
  "save.details": "Speichern und Verbindung",
  "save.connection": "Verbindung",
  "save.changes": "Änderungen",
} satisfies SaveStatusMessages;
