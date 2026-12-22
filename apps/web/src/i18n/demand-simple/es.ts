import type { demandSimpleEn } from "./en";

/** es messages of the simplified demand model; see ./en.ts. */
export const demandSimpleEs: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Resumen",
  "dem2.riders": "Pasajeros",
  "dem2.people": "Habitantes",
  "dem2.jobs": "Empleos",
  "dem2.trips": "Viajes por día laborable",
  "dem2.quick": "Estimación rápida",
  "dem2.fromRegions": "{count} zonas usan los datos de sus regiones.",
  "dzone2.none": "Aún no hay zonas: publique una línea.",
  "dem2.quickRun": "Ejecución rápida",
  "dem2.quickDone": "Ejecución rápida del {when}.",
  "dem2.quickNote":
    "Una ejecución rápida con {zones} zonas más grandes, sin los beneficios para la evaluación: una guía aproximada de los viajeros. Use una ejecución completa para la demanda del proyecto.",
  "dem2.quickTag": ", ejecución rápida",
};
