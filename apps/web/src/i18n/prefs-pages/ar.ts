import type { prefsPagesEn } from "./en";

/** ar messages of Project preferences pages; see ./en.ts. */
export const prefsPagesAr: Record<keyof typeof prefsPagesEn, string> = {
  "prefs.groupFiles": "الاستيراد والتصدير",
  "prefs.spareTitle": "المركبات الاحتياطية",
  "prefs.spareIntro":
    "مركبات تُحفظ احتياطًا فوق المركبات العاملة في ساعة الذروة، كنسبة منها، لكل وسيلة نقل. يحسبها الأسطول في الجداول ← الجداول الزمنية.",
  "tt.tbl.blocksText":
    "كل كتلة هي يوم مركبة واحدة (قطار واحد في السكك الحديدية): خروجها من المستودع، ورحلاتها الواحدة تلو الأخرى مع وقت التوقف عند كل طرف، وعودتها. الأسطول مركبة واحدة لكل كتلة إضافة إلى المركبات الاحتياطية المحددة في تفضيلات المشروع.",
  "ben.variablesShow": "عرض المتغيرات",
  "ben.variablesTitle": "متغيرات الصيغ",
};
