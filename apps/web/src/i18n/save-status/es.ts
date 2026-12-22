import type { SaveStatusMessages } from "./en";

/** Save symbol messages (es). */
export const saveStatusEs = {
  "save.savedAt": "Guardado a las {time}",
  "save.notSaved": "No guardado",
  "save.notSavedYet": "Aún no guardado",
  "save.noConnection": "Sin conexión",
  "save.noServer": "Sin conexión con el servidor.",
  "save.deviceOfflineShort": "Dispositivo sin conexión",
  "save.deviceOffline": "Este dispositivo no tiene conexión.",
  "save.reconnecting": "Reconectando…",
  "save.connected": "Conectado",
  "save.conflictShort": "Conflicto al guardar",
  "save.kept.one": "{count} dibujo se conserva en este dispositivo hasta que se guarde.",
  "save.kept.other": "{count} dibujos se conservan en este dispositivo hasta que se guarden.",
  "save.notKept.one":
    "{count} dibujo no se conserva en este dispositivo: deja esta página abierta hasta que se guarde.",
  "save.notKept.other":
    "{count} dibujos no se conservan en este dispositivo: deja esta página abierta hasta que se guarden.",
  "save.discarded": "Cambios descartados (Usar la suya)",
  "save.bringBack": "Recuperar: {drawing} ({time})",
  "save.details": "Guardado y conexión",
  "save.connection": "Conexión",
  "save.changes": "Cambios",
} satisfies SaveStatusMessages;
