import type { AgentSessionsMessages } from "./en";

/** Agent session messages (fr). */
export const agentSessionsFr = {
  "session.project": "Projets où travaille cet agent",
  "session.choose": "Cochez un ou plusieurs projets",
  "session.account": "Aucun projet : session de compte",
  "session.help":
    "L’agent travaille seulement dans les projets cochés et n’atteint aucun de vos autres projets. Une session de compte ne lit aucun projet : elle peut seulement lister, créer, copier et ouvrir des fichiers de projet.",
  "session.inProject": "Projets : {projects}",
  "session.accountBadge": "Session de compte : liste, crée, copie et ouvre des projets seulement",
} satisfies AgentSessionsMessages;
