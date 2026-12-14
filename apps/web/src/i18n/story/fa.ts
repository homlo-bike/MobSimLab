import type { storyEn } from "./en";

/** fa messages of the story map (#290); see ./en.ts. */
export const storyFa: Record<keyof typeof storyEn, string> = {
  "tab.story": "داستان",
  "drawing.story": "نقشهٔ داستانی",
  "story.title": "نقشهٔ داستانی",
  "story.intro":
    "پروژه را مثل یک داستان تعریف کنید: هر فصل نقشه را به جایی می‌برد، لایه‌های انتخاب‌شده و یک متن را نشان می‌دهد. آن را تمام‌صفحه برای شورا یا مردم ارائه کنید.",
  "story.introView":
    "داستان پروژه را مرور کنید: هر فصل نقشه را جابه‌جا می‌کند و متنش را نشان می‌دهد. آن را تمام‌صفحه ارائه کنید.",
  "story.present": "ارائه",
  "story.add": "افزودن فصل",
  "story.full": "هر داستان حداکثر {n} فصل دارد.",
  "story.newTitle": "فصل {n}",
  "story.untitled": "فصل بی‌عنوان",
  "story.empty": "این پروژه هنوز داستانی ندارد.",
  "story.emptyEdit":
    "هنوز فصلی نیست. نقشه را به جایی که داستان شروع می‌شود ببرید، لایه‌ها را در لایه‌های نقشه انتخاب کنید و سپس یک فصل بیفزایید.",
  "story.chapters": "فصل‌ها",
  "story.edit": "فصل",
  "story.chapter": "فصل",
  "story.chapterTitle": "عنوان",
  "story.text": "متن",
  "story.textHint": "برای شروع بند تازه یک خط خالی بگذارید.",
  "story.useView": "استفاده از نمای فعلی نقشه",
  "story.clearView": "Clear map view",
  "story.layersHint": "تا وقتی فصلی باز است، لایه‌های نقشه تعیین می‌کند چه لایه‌هایی نشان داده شود.",
  "story.moveUp": "بالا",
  "story.moveDown": "پایین",
  "story.delete": "حذف",
  "story.confirmDelete": "فصل «{name}» حذف شود؟",
  "story.stop": "پایان ارائه",
  "story.counter": "فصل {n} از {total}",
  "story.previous": "قبلی",
  "story.next": "بعدی",
  "story.end": "پایان",
};
