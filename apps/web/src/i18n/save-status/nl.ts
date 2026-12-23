import type { SaveStatusMessages } from "./en";

/** Save symbol messages (nl). */
export const saveStatusNl = {
  "save.savedAt": "Opgeslagen om {time}",
  "save.notSaved": "Niet opgeslagen",
  "save.notSavedYet": "Nog niet opgeslagen",
  "save.noConnection": "Geen verbinding",
  "save.noServer": "Geen verbinding met de server.",
  "save.deviceOfflineShort": "Apparaat offline",
  "save.deviceOffline": "Dit apparaat is offline.",
  "save.reconnecting": "Opnieuw verbinden…",
  "save.connected": "Verbonden",
  "save.conflictShort": "Opslagconflict",
  "save.kept.one": "{count} tekening blijft op dit apparaat tot ze is opgeslagen.",
  "save.kept.other": "{count} tekeningen blijven op dit apparaat tot ze zijn opgeslagen.",
  "save.notKept.one":
    "{count} tekening wordt niet op dit apparaat bewaard: houd deze pagina open tot ze is opgeslagen.",
  "save.notKept.other":
    "{count} tekeningen worden niet op dit apparaat bewaard: houd deze pagina open tot ze zijn opgeslagen.",
  "save.discarded": "Weggegooide wijzigingen (Hun versie gebruiken)",
  "save.bringBack": "Terughalen: {drawing} ({time})",
  "save.details": "Opslaan en verbinding",
  "save.connection": "Verbinding",
  "save.changes": "Wijzigingen",
} satisfies SaveStatusMessages;
