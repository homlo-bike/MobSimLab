import type { AgentSessionsMessages } from "./en";

/** Agent session messages (uk). */
export const agentSessionsUk = {
  "session.project": "Проєкти, у яких працює агент",
  "session.choose": "Позначте один або кілька проєктів",
  "session.account": "Без проєкту: сеанс облікового запису",
  "session.help":
    "Агент працює лише в позначених проєктах і не бачить інших. Сеанс облікового запису не читає жодного проєкту: він може лише показувати, створювати, копіювати й відкривати файли проєктів.",
  "session.inProject": "Проєкти: {projects}",
  "session.accountBadge": "Сеанс облікового запису: лише показує, створює, копіює й відкриває проєкти",
} satisfies AgentSessionsMessages;
