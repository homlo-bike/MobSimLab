import type { AgentSessionsMessages } from "./en";

/** Agent session messages (ru). */
export const agentSessionsRu = {
  "session.project": "Проект",
  "session.choose": "Выберите проект",
  "session.account": "Без проекта: сеанс учётной записи",
  "session.help":
    "Агент работает только в этом проекте и не видит другие ваши проекты. Сеанс учётной записи не читает ни один проект: он может только показывать, создавать, копировать и открывать файлы проектов. Чтобы работать в другом проекте, подключите там новый сеанс.",
  "session.inProject": "Проект: {project}",
  "session.accountBadge": "Сеанс учётной записи: только показывает, создаёт, копирует и открывает проекты",
} satisfies AgentSessionsMessages;
