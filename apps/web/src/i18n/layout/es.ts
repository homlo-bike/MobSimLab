import type { layoutEn } from "./en";

/** es messages of the reworked project layout; see ./en.ts. */
export const layoutEs: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Modo historia",
  "layout.storyExit": "Salir del modo historia",
  "layout.street.create": "Crear línea",
  "layout.street.close": "Cerrar la línea",
  "layout.rail.split": "Dividir vía",
  "layout.rail.join": "Unir vías",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Haz clic en la vía seleccionada donde deba cortarse en dos.",
  "layout.rail.joined": "Las vías se han unido en la vía {a}.",
  "layout.rail.changeoverOnEnd":
    "Un cambio de sistema va en un extremo de vía: haz clic en el extremo de una vía.",
  "layout.setup.latchHint":
    "Haz clic en calles o cruces para seleccionarlos; vuelve a hacer clic para quitarlos.",
  "layout.reg.searchButton": "Buscar",
  "layout.reg.searching": "Buscando «{query}»…",
  "layout.acc.osmTitle": "Lugares de OpenStreetMap",
  "layout.acc.osmHint": "Elige qué tipos de lugar cuentan como oportunidades.",
  "layout.acc.pointsTitle": "Tus puntos en el mapa",
  "layout.acc.pointsHint":
    "Añade lugares que los datos del mapa no tienen, como una clínica, una escuela o un gran empleador, con lo que son.",
  "layout.acc.addPoint": "Añadir un punto de destino",
  "layout.acc.placing": "Haz clic en el mapa donde está el lugar (Esc para parar)",
  "layout.acc.newPoint": "Nuevo punto de destino",
  "layout.acc.category": "Qué es",
  "layout.acc.description": "Descripción",
  "layout.acc.savePoint": "Añadir punto",
  "layout.acc.removePoint": "Quitar {name}",
  "layout.acc.cat.health": "Salud",
  "layout.acc.cat.education": "Educación",
  "layout.acc.cat.work": "Trabajo",
  "layout.acc.cat.shopping": "Compras",
  "layout.acc.cat.leisure": "Ocio",
  "layout.acc.cat.other": "Otro",
};
