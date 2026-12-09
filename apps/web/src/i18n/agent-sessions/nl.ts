import type { AgentSessionsMessages } from "./en";

/** Agent session messages (nl). */
export const agentSessionsNl = {
  "session.project": "Project",
  "session.choose": "Kies een project",
  "session.account": "Geen project: accountsessie",
  "session.help":
    "De agent werkt alleen in dit ene project en bereikt geen van je andere projecten. Een accountsessie leest geen project: ze kan alleen projectbestanden tonen, maken, kopiëren en openen. Wil je in een ander project werken, verbind daar dan een nieuwe sessie.",
  "session.inProject": "Project: {project}",
  "session.accountBadge": "Accountsessie: toont, maakt, kopieert en opent alleen projecten",
} satisfies AgentSessionsMessages;
