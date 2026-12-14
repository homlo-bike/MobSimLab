import type { storyEn } from "./en";

/** uk messages of the story map (#290); see ./en.ts. */
export const storyUk: Record<keyof typeof storyEn, string> = {
  "tab.story": "Історія",
  "drawing.story": "карта-історія",
  "story.title": "Карта-історія",
  "story.intro":
    "Розкажіть про проєкт як історію: кожен розділ переносить карту в потрібне місце, показує вибрані шари й текст. Покажіть її на весь екран раді чи мешканцям.",
  "story.introView":
    "Пройдіть історією проєкту: кожен розділ переміщує карту й показує свій текст. Покажіть її на весь екран.",
  "story.present": "Показати",
  "story.add": "Додати розділ",
  "story.full": "В історії не більше {n} розділів.",
  "story.newTitle": "Розділ {n}",
  "story.untitled": "Розділ без назви",
  "story.empty": "У цього проєкту ще немає історії.",
  "story.emptyEdit":
    "Розділів ще немає. Перемістіть карту туди, де починається історія, виберіть шари в «Шарах карти» й додайте розділ.",
  "story.chapters": "Розділи",
  "story.edit": "Розділ",
  "story.chapter": "розділ",
  "story.chapterTitle": "Назва",
  "story.text": "Текст",
  "story.textHint": "Порожній рядок починає новий абзац.",
  "story.useView": "Узяти поточний вигляд карти",
  "story.clearView": "Clear map view",
  "story.layersHint": "Поки розділ відкритий, «Шари карти» задають, які шари він показує.",
  "story.moveUp": "Вище",
  "story.moveDown": "Нижче",
  "story.delete": "Видалити",
  "story.confirmDelete": "Видалити розділ «{name}»?",
  "story.stop": "Завершити показ",
  "story.counter": "Розділ {n} з {total}",
  "story.previous": "Назад",
  "story.next": "Далі",
  "story.end": "Кінець",
};
