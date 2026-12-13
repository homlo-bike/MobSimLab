import type { scenariosUiEn } from "./en";

/** es messages of project scenarios; see ./en.ts. */
export const scenariosUiEs: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Predeterminado",
  "scn2.title": "Escenarios",
  "scn2.intro":
    "Cada escenario es una etapa del proyecto. Cada objeto pertenece a uno o más escenarios, marcados en su configuración, para no dibujar nada dos veces. El mapa, las herramientas y las tablas muestran el escenario elegido en Capas del mapa, y los objetos nuevos van a él.",
  "scn2.nameOf": "Nombre de {name}",
  "scn2.up": "Subir {name}",
  "scn2.down": "Bajar {name}",
  "scn2.archive": "Archivar",
  "scn2.unarchive": "Restaurar",
  "scn2.archived": "archivado",
  "scn2.deleteConfirm": "¿Eliminar {name}? También se eliminan los objetos que solo pertenecen a él.",
  "scn2.deleteYes": "Eliminar",
  "scn2.lastOne": "Un proyecto conserva al menos un escenario.",
  "scn2.new": "Nuevo escenario",
  "scn2.copyFrom": "Empezar con los objetos de",
  "scn2.copyNone": "Ningún objeto",
  "scn2.add": "Añadir escenario",
  "scn2.field": "Escenarios",
  "scn2.mapLabel": "Escenario",
  "scn2.compareIntro":
    "Las cifras de cada escenario, calculadas a partir de los objetos que le pertenecen. Cree y gestione escenarios en Preferencias del proyecto → Escenarios.",
  "scn2.shownTag": "en el mapa",
  "scn2.vsShown": "{change} frente a {name}",
};
