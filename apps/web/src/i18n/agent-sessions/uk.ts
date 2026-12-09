import type { AgentSessionsMessages } from "./en";

/** Agent session messages (uk). */
export const agentSessionsUk = {
  "session.project": "Проєкт",
  "session.choose": "Виберіть проєкт",
  "session.account": "Без проєкту: сеанс облікового запису",
  "session.help":
    "Агент працює лише в цьому проєкті й не бачить інших ваших проєктів. Сеанс облікового запису не читає жодного проєкту: він може лише показувати, створювати, копіювати й відкривати файли проєктів. Щоб працювати в іншому проєкті, підключіть там новий сеанс.",
  "session.inProject": "Проєкт: {project}",
  "session.accountBadge": "Сеанс облікового запису: лише показує, створює, копіює й відкриває проєкти",
} satisfies AgentSessionsMessages;
