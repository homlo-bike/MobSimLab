import { simlabEn } from "./en";

/** es messages of the Sim Lab's Test tab; see ./en.ts. */
export const simlabEs: Record<keyof typeof simlabEn, string> = {
  "simlab.intro":
    "Simula todo el sistema, o un periodo, en el servidor. La consola muestra cada paso mientras se ejecuta.",
  "simlab.full": "Simulación completa",
  "simlab.period": "Un periodo",
  "simlab.check.capacity": "Hallar la capacidad máxima",
  "simlab.check.ridership": "Estimaciones de viajeros",
  "simlab.check.peaks": "Simular horas punta de calle",
  "simlab.check.conflicts": "Contar conflictos de vehículos",
  "simlab.run": "Ejecutar simulación",
  "simlab.noLines": "Añada líneas primero",
  "simlab.journeyFirst": "Ejecute primero una simulación completa.",
  "simlab.step": "Paso {n} de {total}: {step}",
  "simlab.step.calendar": "Cifras del día",
  "simlab.step.movement": "Movimiento, {day}",
  "simlab.step.capacity": "Capacidad, {period}",
  "simlab.step.road": "Hora punta de calle, {peak}",
  "simlab.step.ridership": "Demanda de viajeros",
  "simlab.step.ferry": "Ferris, {period}",
  "simlab.ferry.roundTrip": "Vuelta completa",
  "simlab.ferry.trips": "{n} viajes en el período",
  "simlab.ferry.vessels": "Buques",
  "simlab.ferry.berthWaits": "Esperas de atraque",
  "simlab.ferry.berthWaitsHint": "por ejecución, {min} min en total",
  "simlab.ferry.pierWaits": "{pier}: {waits} esperas por ejecución, {min} min en total (atraques: {berths}).",
  "simlab.ferry.left":
    "Tras el período, los buques siguen con {min} min de retraso de media: la escala en los extremos es demasiado corta para recuperar.",
  "simlab.ferry.method":
    "Cada línea de ferri se ejecutó {runs} veces con las salidas tardías de la prueba ferroviaria; una salida con más de {late} de retraso cuenta como tarde. Un buque espera frente al muelle mientras todos sus atraques están ocupados. Las líneas que comparten un muelle tienen cada una sus atraques.",
  "simlab.ridership.full": "{trips} viajes al día, {transit} de ellos en transporte público ({zones} zonas).",
  "simlab.ridership.quick":
    "Estimación rápida: {trips} viajes al día, {transit} de ellos en transporte público ({zones} zonas, agrupadas para ir más rápido).",
  "simlab.ridership.note": "No se modeló la demanda de viajeros: {note}.",
  "simlab.done": "Simulación completada.",
  "simlab.paused": "Simulación en pausa.",
  "simlab.stopped": "Simulación detenida.",
  "simlab.pause": "Pausa",
  "simlab.resume": "Reanudar",
  "simlab.saved": "Simulaciones guardadas",
  "simlab.none": "Aún no hay simulaciones guardadas.",
  "simlab.tag": "Escenario: {name}",
  "simlab.tagHidden":
    "El mapa no puede cambiar al escenario de esta simulación, {name}: se ha archivado o eliminado.",
  "simlab.status.paused": "En pausa",
  "simlab.stopFirst": "Deténgala primero",
  "simlab.replay": "Repetición",
  "simlab.day": "Día",
  "simlab.time": "Hora",
  "simlab.prefs.title": "Simulación",
};
