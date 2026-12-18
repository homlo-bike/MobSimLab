import type { VersionHistoryMessages } from "./en";

/** Version history messages (ar). */
export const versionHistoryAr = {
  "history.title": "سجل الإصدارات",
  "history.kept":
    "يُحتفظ بكل حفظ: كل ما في آخر 24 ساعة، ثم واحد لكل ساعة لمدة أسبوع، ثم واحد لكل يوم لمدة 90 يومًا.",
  "history.part": "الجزء",
  "history.version": "الإصدار {n}",
  "history.current": "الحالي",
  "history.agent": "{name} (وكيل)",
  "history.stations": "المحطات: {n}",
  "history.tracks": "المسارات: {n}",
  "history.km": "كم المسارات: {n}",
  "history.lines": "الخطوط: {n}",
  "history.restoredFrom": "مستعاد من الإصدار {n}",
  "history.preview": "معاينة على الخريطة",
  "history.restore": "استعادة",
  "history.restored": "استُعيد الإصدار {n} بوصفه الإصدار {m}.",
  "history.clash": "حفظ شخص ما هذا الجزء قبل لحظات. حاول مرة أخرى.",
  "history.unsaved": "لا تزال آخر تغييراتك قيد الحفظ. حاول مرة أخرى بعد لحظة.",
  "history.empty": "لا توجد إصدارات محفوظة بعد.",
  "history.more": "عرض الإصدارات الأقدم",
  "history.previewing": "يظهر الإصدار {n} من {when} على الخريطة باللون البنفسجي. لا يتغير المشروع.",
  "history.back": "العودة إلى السجل",
  "history.closePreview": "إغلاق المعاينة",
  "history.bigRemoval":
    "يزيل هذا التغيير {removed} من {total} محطة ومسار وتحويلة في السكة الحديدية. لن يُحفظ حتى تختار.",
  "history.saveAnyway": "احفظ على أي حال",
  "history.deleteOlder": "حذف الإصدارات الأقدم",
  "history.deleteOlderAsk": "حذف كل الإصدارات عدا الحالي؟ لا يمكن التراجع عن ذلك.",
  "history.deletedOlder": "حُذف {n} من الإصدارات الأقدم.",
} satisfies VersionHistoryMessages;
