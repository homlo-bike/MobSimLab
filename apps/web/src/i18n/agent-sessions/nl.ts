import type { AgentSessionsMessages } from "./en";

/** Agent session messages (nl). */
export const agentSessionsNl = {
  "session.project": "Projecten waarin deze agent werkt",
  "session.choose": "Vink een of meer projecten aan",
  "session.account": "Geen project: accountsessie",
  "session.help":
    "De agent werkt alleen in de aangevinkte projecten en bereikt geen van je andere. Een accountsessie leest geen project: ze kan alleen projectbestanden tonen, maken, kopiëren en openen.",
  "session.inProject": "Projecten: {projects}",
  "session.accountBadge": "Accountsessie: toont, maakt, kopieert en opent alleen projecten",
} satisfies AgentSessionsMessages;
