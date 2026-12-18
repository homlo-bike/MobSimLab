import type { VersionHistoryMessages } from "./en";

/** Version history messages (es). */
export const versionHistoryEs = {
  "history.title": "Historial de versiones",
  "history.kept":
    "Se guarda cada guardado: todos los de las últimas 24 horas, luego uno por hora durante una semana y luego uno por día durante 90 días.",
  "history.part": "Parte",
  "history.version": "Versión {n}",
  "history.current": "Actual",
  "history.agent": "{name} (agente)",
  "history.stations": "Estaciones: {n}",
  "history.tracks": "Vías: {n}",
  "history.km": "Km de vía: {n}",
  "history.lines": "Líneas: {n}",
  "history.restoredFrom": "Restaurada desde la versión {n}",
  "history.preview": "Ver en el mapa",
  "history.restore": "Restaurar",
  "history.restored": "La versión {n} se restauró como versión {m}.",
  "history.clash": "Alguien acaba de guardar esta parte. Inténtelo de nuevo.",
  "history.unsaved": "Sus últimos cambios aún se están guardando. Inténtelo de nuevo en un momento.",
  "history.empty": "Aún no hay versiones guardadas.",
  "history.more": "Mostrar versiones anteriores",
  "history.previewing": "La versión {n} del {when} se muestra en morado en el mapa. El proyecto no cambia.",
  "history.back": "Volver al historial",
  "history.closePreview": "Cerrar vista previa",
  "history.bigRemoval":
    "Este cambio elimina {removed} de las {total} estaciones, vías y desvíos del ferrocarril. No se guarda hasta que usted elija.",
  "history.saveAnyway": "Guardar de todos modos",
  "history.deleteOlder": "Eliminar versiones anteriores",
  "history.deleteOlderAsk": "¿Eliminar todas las versiones excepto la actual? No se puede deshacer.",
  "history.deletedOlder": "Se eliminaron {n} versiones anteriores.",
} satisfies VersionHistoryMessages;
