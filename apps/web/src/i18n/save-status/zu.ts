import type { SaveStatusMessages } from "./en";

/** Save symbol messages (zu). */
export const saveStatusZu = {
  "save.savedAt": "Kugcinwe ngo-{time}",
  "save.notSaved": "Akugcinwanga",
  "save.notSavedYet": "Akukagcinwa",
  "save.noConnection": "Akukho kuxhumana",
  "save.noServer": "Akukho kuxhumana neseva.",
  "save.deviceOfflineShort": "Idivayisi ayixhunyiwe",
  "save.deviceOffline": "Le divayisi ayixhunyiwe ku-inthanethi.",
  "save.reconnecting": "Iyaxhuma kabusha…",
  "save.connected": "Ixhunyiwe",
  "save.conflictShort": "Ukungqubuzana kokugcina",
  "save.kept.one": "Umdwebo ongu-{count} ugcinwe kule divayisi uze ulondolozwe.",
  "save.kept.other": "Imidwebo engu-{count} igcinwe kule divayisi ize ilondolozwe.",
  "save.notKept.one":
    "Umdwebo ongu-{count} awugcinwanga kule divayisi: shiya leli khasi livuliwe uze ulondolozwe.",
  "save.notKept.other":
    "Imidwebo engu-{count} ayigcinwanga kule divayisi: shiya leli khasi livuliwe ize ilondolozwe.",
  "save.discarded": "Izinguquko ozilahlile (Sebenzisa okwabo)",
  "save.bringBack": "Buyisa: {drawing} ({time})",
  "save.details": "Ukugcina nokuxhumana",
  "save.connection": "Ukuxhumana",
  "save.changes": "Izinguquko",
} satisfies SaveStatusMessages;
