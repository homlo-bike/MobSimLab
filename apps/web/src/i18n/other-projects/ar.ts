import type { otherProjectsEn } from "./en";

/** العربية: messages of the other projects shown as read-only map layers. */
export const otherProjectsAr: Record<keyof typeof otherProjectsEn, string> = {
  "otherProjects.tag": "مشروع آخر",
  "otherProjects.unnamed": "مشروع آخر",
  "otherProjects.add": "عرض مشروع آخر…",
  "otherProjects.pick": "المشروع المراد عرضه",
  "otherProjects.choose": "اختر مشروعًا",
  "otherProjects.none": "لا توجد مشاريع أخرى يمكنك فتحها",
  "otherProjects.loading": "جارٍ تحميل مشاريعك…",
  "otherProjects.pickHint":
    "تظهر شبكته طبقةً للقراءة فقط لكل أعضاء هذا المشروع. إنها لقطة: التغييرات التي تُجرى هناك تظهر هنا بعد أن يحدّثها أحد.",
  "otherProjects.addThis": "اعرضه",
  "otherProjects.adding": "جارٍ أخذ اللقطة…",
  "otherProjects.close": "إغلاق",
  "otherProjects.full": "يمكن عرض {n} مشاريع أخرى على الأكثر.",
  "otherProjects.snapshot": "لقطة بتاريخ {date}:",
  "otherProjects.counts": "{lines} خطوط، {stops} مواقف، {stations} محطات، {depots} مستودعات.",
  "otherProjects.readOnly":
    "للقراءة فقط. انقر خطًا أو موقفًا أو محطة أو مستودعًا أو سكة لترى ما هو. المواقف والمحطات الجديدة تلتصق بمواقفه ومحطاته.",
  "otherProjects.show": "عرض",
  "otherProjects.element.lines": "الخطوط",
  "otherProjects.element.stops": "المواقف والمحطات",
  "otherProjects.element.depots": "المستودعات",
  "otherProjects.element.tracks": "سكة الحديد",
  "otherProjects.refresh": "تحديث اللقطة",
  "otherProjects.refreshing": "جارٍ التحديث…",
  "otherProjects.remove": "إزالة",
  "otherProjects.failed": "تعذّر أخذ لقطة من {name}: {error}",
  "otherProjects.tooLarge": "اللقطات أكبر من أن تُحفظ مع هذا المشروع. أزل مشروعًا آخر أولًا.",
  "otherProjects.kind.line": "خط",
  "otherProjects.kind.stop": "موقف",
  "otherProjects.kind.station": "محطة",
  "otherProjects.kind.depot": "مستودع",
  "otherProjects.kind.track": "سكة",
  "otherProjects.click.lines": "الخطوط: {lines}",
  "otherProjects.click.note": "مشروع آخر، للقراءة فقط (لقطة بتاريخ {date})",
};
