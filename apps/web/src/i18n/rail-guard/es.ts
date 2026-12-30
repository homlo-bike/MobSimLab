import type { RailGuardMessages } from "./en";

/** Rail guard messages (es). */
export const railGuardEs = {
  "railGuard.title": "Guardados del ferrocarril por agentes",
  "railGuard.help":
    "Reglas que debe cumplir todo agente que guarde el ferrocarril directamente. Los guardados de una persona nunca se retienen, ni los agentes que proponen sus cambios para revisión.",
  "railGuard.tracks": "Vías protegidas",
  "railGuard.tracksHelp":
    "Ids de vías que los agentes no pueden cambiar ni quitar, ni añadir, cambiar o quitar un desvío en ellas. Sepárelos con comas; vacío: ninguna.",
  "railGuard.move": "Desplazamiento máximo de un desvío por guardado, m",
  "railGuard.moveHelp": "Vacío: sin límite.",
  "railGuard.cooldown": "Pausa tras el guardado del ferrocarril por una persona, minutos",
  "railGuard.cooldownHelp":
    "Los agentes no pueden guardar el ferrocarril durante este tiempo después de que una persona lo guardó. Vacío: sin pausa.",
  "railGuard.saved": "Reglas guardadas.",
  "railGuard.owners": "Solo los propietarios del proyecto cambian estas reglas.",
  "railGuard.badTracks": "Los ids de vías son números enteros separados por comas.",
} satisfies RailGuardMessages;
