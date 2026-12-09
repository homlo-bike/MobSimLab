import type { AgentSessionsMessages } from "./en";

/** Agent session messages (fr). */
export const agentSessionsFr = {
  "session.project": "Projet",
  "session.choose": "Choisir un projet",
  "session.account": "Aucun projet : session de compte",
  "session.help":
    "L’agent travaille dans ce seul projet et n’atteint aucun de vos autres projets. Une session de compte ne lit aucun projet : elle peut seulement lister, créer, copier et ouvrir des fichiers de projet. Pour travailler dans un autre projet, connectez-y une nouvelle session.",
  "session.inProject": "Projet : {project}",
  "session.accountBadge": "Session de compte : liste, crée, copie et ouvre des projets seulement",
} satisfies AgentSessionsMessages;
