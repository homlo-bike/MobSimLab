import type { scenariosUiEn } from "./en";

/** es messages of project scenarios; see ./en.ts. */
export const scenariosUiEs: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Predeterminado",
  "scn2.title": "Escenarios",
  "scn2.intro":
    "Cada objeto pertenece a uno o más escenarios. El mapa muestra el escenario elegido en Capas.",
  "scn2.nameOf": "Nombre de {name}",
  "scn2.up": "Subir",
  "scn2.down": "Bajar",
  "scn2.archive": "Archivar",
  "scn2.unarchive": "Restaurar",
  "scn2.archived": "Archivado",
  "scn2.deleteConfirm": "¿Eliminar {name}? Los objetos que solo están en él también se eliminan.",
  "scn2.deleteYes": "Eliminar",
  "scn2.lastOne": "Último escenario",
  "scn2.new": "Nuevo escenario",
  "scn2.copyFrom": "Copiar objetos de",
  "scn2.copyNone": "Ninguno",
  "scn2.add": "Añadir escenario",
  "scn2.field": "Escenarios",
  "scn2.mapLabel": "Escenario",
  "scn2.compareIntro": "Cifras de cada escenario. Gestione los escenarios en las preferencias del proyecto.",
  "scn2.shownTag": "En el mapa",
  "scn2.vsShown": "{change} frente a {name}",
  "scn2.runOf": "Ejecución del {when}",
  "scn2.runOlder": "Ejecución del {when} (no la más reciente)",
  "scn2.noRun": "Sin ejecución aún",
  "scn2.runStale": "Desactualizada",
  "scn2.run": "Ejecutar",
  "scn2.runName": "Ejecutar {name}",
  "scn2.runNote": "Ejecutar abre Sim Lab con ese escenario en el mapa.",
};
