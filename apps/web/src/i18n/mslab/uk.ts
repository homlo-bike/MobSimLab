import type { MslabMessages } from "./en";

/** .mslab project file messages (uk). */
export const mslabUk = {
  "menu.saveMslab": "Зберегти як файл .mslab",
  "home.openMslab": "Відкрити файл .mslab",
  "home.openingMslab": "Відкриття файлу…",
  "home.openedMslab": "«{name}» відкрито як новий проєкт.",
  "home.leftOut": "Не перенесено: {list}",
  "mslab.body":
    "Зберігає креслення, налаштування, сценарії та плагіни проєкту в одному файлі, який можна знову відкрити в будь-якому MobSimLab.",
  "mslab.runs": "Додати збережені симуляції (файл буде більшим)",
  "mslab.map":
    "Додати картографічні дані для статичного переглядача: вулиці, будівлі, населення та дані країни для території проєкту (файл більший; може тривати кілька хвилин)",
  "static.empty":
    "На цьому сайті ще немає проєктів. Покладіть файли .mslab у теку projects і запустіть tools/add-projects.mjs.",
  "mslab.save": "Зберегти файл",
  "mslab.saving": "Збереження файлу…",
  "mslab.saveFailed": "Не вдалося зберегти файл: {reason}",
  "savedFiles.title": "Збережені файли проєкту",
  "savedFiles.intro":
    "Виберіть, що містить збережений файл .mslab. Проєкт, відкритий із файлу, одразу використовує ці дані. Розміри вказано до стиснення файлу.",
  "savedFiles.refresh": "Оновити",
  "savedFiles.loadFailed": "Не вдалося завантажити розміри.",
  "savedFiles.whenSaving": "Створюється під час збереження файлу",
  "savedFiles.none": "Поки немає",
  "savedFiles.from": "Джерело: {source}",
  "savedFiles.at": "Оновлено {date}",
  "savedFiles.update": "Оновити",
  "savedFiles.updateOf": "Оновити: {name}",
  "savedFiles.always": "Зберігається завжди",
  "savedFiles.later": "Поки не зберігається у файлах: з’явиться в одному з наступних оновлень",
  "savedFiles.include": "Включати до збережених файлів: {name}",
  "savedFiles.total": "Зараз зберігається у файлах: {size} до стиснення",
  "savedFiles.design": "Креслення та налаштування",
  "savedFiles.vehicles": "Власні транспортні засоби та парк",
  "savedFiles.processed": "Обчислені результати (розклади, таблиці, ГІС, схема)",
  "savedFiles.runs": "Розрахунки моделювання та попиту (з матрицями кореспонденцій)",
  "savedFiles.comments": "Коментарі та обговорення",
  "savedFiles.history": "Історія змін",
  "savedFiles.osm": "Дані OpenStreetMap території проєкту",
  "savedFiles.liveTiles": "Фрагменти карти, завантажені інструментами в реальному часі",
  "savedFiles.elevation": "Висоти",
  "savedFiles.population": "Населення",
  "savedFiles.uploads": "Ваші завантажені файли карти, висот і населення",
  "savedFiles.facts": "Дані про місцезнаходження (країна, свята, клімат)",
  "savedFiles.economy": "Економічні дані (Світовий банк)",
  "savedFiles.otherFetched": "Інші завантажені дані (прокат велосипедів, глибини, місця)",
  "savedFiles.viewerMap": "Картографічні дані для статичного переглядача",
  "mslab.results":
    "Включити результати, обчислені інструментами (проєкт відкриється без повторного обчислення)",
  "mslab.vehicles": "Включити власні транспортні засоби та парк проєкту",
  "mslab.fromPrefs": "Цей вибір береться з Налаштувань проєкту → Збережені файли проєкту.",
  "mslab.comments": "Включити коментарі та обговорення",
  "mslab.history": "Включити історію змінених значень",
  "mslab.fetched":
    "Включити завантажені дані (плитки карти, висоти, населення, показники клімату та економіки), як вибрано в налаштуваннях проєкту",
  "mslab.fromFile": "з файлу проєкту",
  "missingData.title": "Дані, яких не було у файлі",
  "missingData.body":
    "Проєкт «{name}» відкрито без наведених нижче даних. Нічого не завантажується, доки ви про це не попросите. Кнопка «Завантажити» відкриває проєкт там, де запускається завантаження.",
  "missingData.download": "Завантажити",
  "missingData.downloadOf": "Завантажити: {name}",
  "missingData.later": "Не зараз",
  "missingData.tooLarge":
    "Файл більший за {max}, які відкриває цей MobSimLab, тому його відкрито без: {list}.",
} satisfies MslabMessages;
