import type { AgentSessionsMessages } from "./en";

/** Agent session messages (de). */
export const agentSessionsDe = {
  "session.project": "Projekt",
  "session.choose": "Projekt wählen",
  "session.account": "Kein Projekt: Kontositzung",
  "session.help":
    "Der Agent arbeitet nur in diesem einen Projekt und erreicht keines Ihrer anderen Projekte. Eine Kontositzung liest kein Projekt: Sie kann Projekte nur auflisten, anlegen, kopieren und aus Dateien öffnen. Um in einem anderen Projekt zu arbeiten, verbinden Sie dort eine neue Sitzung.",
  "session.inProject": "Projekt: {project}",
  "session.accountBadge": "Kontositzung: listet, legt an, kopiert und öffnet nur Projekte",
} satisfies AgentSessionsMessages;
