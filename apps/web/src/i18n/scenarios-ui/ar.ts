import type { scenariosUiEn } from "./en";

/** ar messages of project scenarios; see ./en.ts. */
export const scenariosUiAr: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "الافتراضي",
  "scn2.title": "السيناريوهات",
  "scn2.intro":
    "كل سيناريو مرحلة من مراحل المشروع. ينتمي كل عنصر إلى سيناريو واحد أو أكثر، يُحدَّد في إعداداته، فلا يُرسم شيء مرتين. تعرض الخريطة والأدوات والجداول السيناريو المختار في طبقات الخريطة، وتُضاف العناصر الجديدة إليه.",
  "scn2.nameOf": "اسم {name}",
  "scn2.up": "نقل {name} لأعلى",
  "scn2.down": "نقل {name} لأسفل",
  "scn2.archive": "أرشفة",
  "scn2.unarchive": "استعادة",
  "scn2.archived": "مؤرشف",
  "scn2.deleteConfirm": "حذف {name}؟ تُحذف أيضًا العناصر التي تنتمي إليه وحده.",
  "scn2.deleteYes": "احذفه",
  "scn2.lastOne": "يحتفظ المشروع بسيناريو واحد على الأقل.",
  "scn2.new": "سيناريو جديد",
  "scn2.copyFrom": "البدء بعناصر",
  "scn2.copyNone": "بلا عناصر",
  "scn2.add": "إضافة سيناريو",
  "scn2.field": "السيناريوهات",
  "scn2.mapLabel": "السيناريو",
  "scn2.compareIntro":
    "أرقام كل سيناريو، محسوبة من العناصر التي تنتمي إليه. أنشئ السيناريوهات وأدرها في تفضيلات المشروع ← السيناريوهات.",
  "scn2.shownTag": "على الخريطة",
  "scn2.vsShown": "{change} مقارنة بـ {name}",
};
