import type { demandSimpleEn } from "./en";

/** pt messages of the simplified demand model; see ./en.ts. */
export const demandSimplePt: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Resumo",
  "dem2.riders": "Passageiros",
  "dem2.people": "Habitantes",
  "dem2.jobs": "Empregos",
  "dem2.trips": "Viagens por dia útil",
  "dem2.quick": "Estimativa rápida",
  "dem2.fromRegions": "{count} zonas usam os seus valores de regiões.",
  "dzone2.none": "Ainda não há zonas: execute as linhas no Sim Lab.",
};
