import type { AgentSessionsMessages } from "./en";

/** Agent session messages (ru). */
export const agentSessionsRu = {
  "session.project": "Проекты, в которых работает агент",
  "session.choose": "Отметьте один или несколько проектов",
  "session.account": "Без проекта: сеанс учётной записи",
  "session.help":
    "Агент работает только в отмеченных проектах и не видит остальные. Сеанс учётной записи не читает ни один проект: он может только показывать, создавать, копировать и открывать файлы проектов.",
  "session.inProject": "Проекты: {projects}",
  "session.accountBadge": "Сеанс учётной записи: только показывает, создаёт, копирует и открывает проекты",
} satisfies AgentSessionsMessages;
