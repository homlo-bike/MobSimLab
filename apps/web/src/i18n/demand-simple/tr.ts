import type { demandSimpleEn } from "./en";

/** tr messages of the simplified demand model; see ./en.ts. */
export const demandSimpleTr: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "Özet",
  "dem2.riders": "Yolcular",
  "dem2.people": "Nüfus",
  "dem2.jobs": "İşler",
  "dem2.trips": "Hafta içi yolculuk",
  "dem2.quick": "Hızlı tahmin",
  "dem2.fromRegions": "{count} bölge sizin alan değerlerinizi kullanıyor.",
  "dzone2.none": "Henüz bölge yok: hatları Sim Lab'de çalıştırın.",
};
