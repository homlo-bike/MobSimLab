import type { AgentSessionsMessages } from "./en";

/** Agent session messages (de). */
export const agentSessionsDe = {
  "session.project": "Projekte, in denen dieser Agent arbeitet",
  "session.choose": "Ein oder mehrere Projekte ankreuzen",
  "session.account": "Kein Projekt: Kontositzung",
  "session.help":
    "Der Agent arbeitet nur in den angekreuzten Projekten und erreicht keines Ihrer anderen. Eine Kontositzung liest kein Projekt: Sie kann Projekte nur auflisten, anlegen, kopieren und aus Dateien öffnen.",
  "session.inProject": "Projekte: {projects}",
  "session.accountBadge": "Kontositzung: listet, legt an, kopiert und öffnet nur Projekte",
} satisfies AgentSessionsMessages;
