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
  "dzone2.none": "Aún no hay zonas: ejecute las líneas en Sim Lab.",
};
