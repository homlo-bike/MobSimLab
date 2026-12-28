import type { ResultsMessages } from "./en";

/** Messages for calculated results saved with the project (es). */
export const resultsEs = {
  "results.saved": "Guardado con el proyecto.",
  "results.savedAt": "Guardado con el proyecto, calculado el {when}.",
  "results.stale": "Desactualizado: algo de lo que depende ha cambiado desde que se calculó.",
  "results.staleAt": "Desactualizado: algo de lo que depende ha cambiado desde que se calculó el {when}.",
  "results.recalculate": "Recalcular",
  "results.recalculating": "Recalculando…",
  "results.saveFailed": "No se pudo guardar con el proyecto: {error}",
  "results.notCalculated": "Aún sin calcular: no se ha calculado nada a partir de este ferrocarril.",
  "results.calculate": "Calcular",
  "results.noRun":
    "Todavía no hay una simulación completa de {scenario}: los viajeros salen de las estimaciones por fórmula hasta que se ejecute una.",
  "results.runInSimLab": "Ejecutar en Sim Lab",
  "results.fromRun": "Viajeros de la simulación completa del {when}.",
  "results.calculating": "Calculando",
  "results.step.railway": "Construyendo el ferrocarril",
  "results.step.service": "Planificando el servicio de día laborable",
  "results.step.timetable": "Planificando el horario: {day}",
  "results.step.timetables": "Planificando los horarios",
  "results.step.costs": "Calculando las cantidades para los costes",
  "results.step.benefits": "Calculando los tiempos de viaje para los beneficios",
  "results.timeLeft": "quedan unos {time}",
  "results.sec": "{n} s",
  "results.min": "{n} min",
  "results.waitingMapData": "Esperando datos del mapa de OpenStreetMap",
  "results.done": "Hecho",
  "results.staleBar":
    "Las tablas, los costes, los horarios y el esquema están desactualizados: el proyecto ha cambiado desde que se calcularon.",
} satisfies ResultsMessages;
