import type { AgentExtrasMessages } from "./en";

/** Agent extras messages (fr). */
export const agentExtrasFr = {
  "agentx.settings": "Réglages",
  "agentx.projects": "Projets",
  "agentx.accessHelp":
    "Ce que cet agent peut faire dans vos projets. Il n'obtient jamais plus que votre propre rôle. Lecture seule : il lit, mais ne change rien et ne lance aucun calcul. Masqué : il ne voit pas le projet. Les projets que l'agent crée lui-même lui restent ouverts.",
  "agentx.default": "Autres projets",
  "agentx.access.write": "Utiliser et modifier",
  "agentx.access.read": "Lecture seule",
  "agentx.access.none": "Masqué",
  "agentx.addProject": "Choisir un projet",
  "agentx.add": "Ajouter",
  "agentx.remove": "Retirer",
  "agentx.limits": "Limites par jour",
  "agentx.runsPerDay": "Calculs par jour",
  "agentx.computePerDay": "Minutes de worker par jour",
  "agentx.noLimit": "Sans limite",
  "agentx.used": "Dans les dernières 24 heures : {runs} calculs, {minutes} minutes de worker.",
  "agentx.save": "Enregistrer",
  "agentx.saved": "Enregistré.",
} satisfies AgentExtrasMessages;
