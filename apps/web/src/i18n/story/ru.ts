import type { storyEn } from "./en";

/** ru messages of the story map (#290); see ./en.ts. */
export const storyRu: Record<keyof typeof storyEn, string> = {
  "tab.story": "История",
  "drawing.story": "карта-история",
  "story.title": "Карта-история",
  "story.intro":
    "Расскажите о проекте как историю: каждая глава переносит карту в нужное место, показывает выбранные слои и текст. Покажите её на весь экран совету или жителям.",
  "story.introView":
    "Пройдите по истории проекта: каждая глава перемещает карту и показывает свой текст. Покажите её на весь экран.",
  "story.present": "Показать",
  "story.add": "Добавить главу",
  "story.full": "В истории не больше {n} глав.",
  "story.newTitle": "Глава {n}",
  "story.untitled": "Глава без названия",
  "story.empty": "У этого проекта пока нет истории.",
  "story.emptyEdit":
    "Глав пока нет. Переместите карту туда, где начинается история, выберите слои в «Слоях карты» и добавьте главу.",
  "story.chapters": "Главы",
  "story.edit": "Глава",
  "story.chapter": "глава",
  "story.chapterTitle": "Название",
  "story.text": "Текст",
  "story.textHint": "Пустая строка начинает новый абзац.",
  "story.useView": "Взять текущий вид карты",
  "story.clearView": "Clear map view",
  "story.layersHint": "Пока глава открыта, «Слои карты» задают, какие слои она показывает.",
  "story.moveUp": "Выше",
  "story.moveDown": "Ниже",
  "story.delete": "Удалить",
  "story.confirmDelete": "Удалить главу «{name}»?",
  "story.stop": "Завершить показ",
  "story.counter": "Глава {n} из {total}",
  "story.previous": "Назад",
  "story.next": "Далее",
  "story.end": "Конец",
};
