import type { storyEn } from "./en";

/** ar messages of the story map (#290); see ./en.ts. */
export const storyAr: Record<keyof typeof storyEn, string> = {
  "tab.story": "القصة",
  "drawing.story": "خريطة قصصية",
  "story.title": "الخريطة القصصية",
  "story.intro":
    "اعرض المشروع كقصة: كل فصل ينقل الخريطة إلى مكان ويعرض الطبقات المختارة له ونصًا. قدّمه بملء الشاشة أمام مجلس أو للجمهور.",
  "story.introView": "تصفّح قصة المشروع: كل فصل يحرّك الخريطة ويعرض نصه. قدّمها بملء الشاشة.",
  "story.present": "تقديم",
  "story.add": "إضافة فصل",
  "story.full": "القصة لا تتجاوز {n} فصلًا.",
  "story.newTitle": "الفصل {n}",
  "story.untitled": "فصل بلا عنوان",
  "story.empty": "لا توجد قصة لهذا المشروع بعد.",
  "story.emptyEdit":
    "لا توجد فصول بعد. انقل الخريطة إلى حيث تبدأ القصة، واختر الطبقات من طبقات الخريطة، ثم أضف فصلًا.",
  "story.chapters": "الفصول",
  "story.edit": "الفصل",
  "story.chapter": "فصل",
  "story.chapterTitle": "العنوان",
  "story.text": "النص",
  "story.textHint": "اترك سطرًا فارغًا لبدء فقرة جديدة.",
  "story.useView": "استخدام عرض الخريطة الحالي",
  "story.clearView": "Clear map view",
  "story.layersHint": "ما دام الفصل مفتوحًا، تحدد طبقات الخريطة الطبقات التي يعرضها.",
  "story.moveUp": "إلى الأعلى",
  "story.moveDown": "إلى الأسفل",
  "story.delete": "حذف",
  "story.confirmDelete": "هل تريد حذف الفصل «{name}»؟",
  "story.stop": "إنهاء التقديم",
  "story.counter": "الفصل {n} من {total}",
  "story.previous": "السابق",
  "story.next": "التالي",
  "story.end": "النهاية",
};
