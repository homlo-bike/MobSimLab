import type { demandSimpleEn } from "./en";

/** ar messages of the simplified demand model; see ./en.ts. */
export const demandSimpleAr: Record<keyof typeof demandSimpleEn, string> = {
  "dem2.summary": "ملخص",
  "dem2.riders": "الركاب",
  "dem2.people": "السكان",
  "dem2.jobs": "الوظائف",
  "dem2.trips": "الرحلات في يوم عمل",
  "dem2.quick": "تقدير سريع",
  "dem2.fromRegions": "{count} منطقة تستخدم أرقام مناطقك.",
  "dzone2.none": "لا توجد مناطق بعد: شغّل الخطوط في Sim Lab.",
};
