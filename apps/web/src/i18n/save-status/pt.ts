import type { SaveStatusMessages } from "./en";

/** Save symbol messages (pt). */
export const saveStatusPt = {
  "save.savedAt": "Guardado às {time}",
  "save.notSaved": "Não guardado",
  "save.notSavedYet": "Ainda não guardado",
  "save.noConnection": "Sem ligação",
  "save.noServer": "Sem ligação ao servidor.",
  "save.deviceOfflineShort": "Dispositivo offline",
  "save.deviceOffline": "Este dispositivo está offline.",
  "save.reconnecting": "A restabelecer ligação…",
  "save.connected": "Ligado",
  "save.conflictShort": "Conflito ao guardar",
  "save.kept.one": "{count} desenho fica neste dispositivo até ser guardado.",
  "save.kept.other": "{count} desenhos ficam neste dispositivo até serem guardados.",
  "save.notKept.one":
    "{count} desenho não fica neste dispositivo: mantém esta página aberta até ser guardado.",
  "save.notKept.other":
    "{count} desenhos não ficam neste dispositivo: mantém esta página aberta até serem guardados.",
  "save.discarded": "Alterações descartadas (Usar a dela)",
  "save.bringBack": "Recuperar: {drawing} ({time})",
  "save.details": "Gravação e ligação",
  "save.connection": "Ligação",
  "save.changes": "Alterações",
} satisfies SaveStatusMessages;
