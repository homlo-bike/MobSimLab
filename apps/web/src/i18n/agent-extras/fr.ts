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
  "agentx.access.propose": "Proposer des modifications",
  "agentx.proposeHelp":
    "Proposer des modifications : ce que l'agent change dans les parties enregistrées du projet attend sous forme de proposition, que vous acceptez ou refusez. Les autres modifications sont refusées.",
  "agentx.changes": "Modifications",
  "agentx.noChanges": "Cet agent n'a rien modifié ces 30 derniers jours.",
  "agentx.session": "{project}, de {from} à {to}",
  "agentx.sessionParts": "Modifié : {parts}",
  "agentx.undo": "Annuler",
  "agentx.undone": "Annulé",
  "agentx.undoConflict":
    "Quelqu'un a enregistré {parts} après l'agent. Annuler quand même remplace aussi ces modifications ultérieures.",
  "agentx.undoAnyway": "Annuler quand même",
  "agentx.undoDone": "Annulé : {parts}.",
  "agentx.proposals": "Propositions des agents",
  "agentx.proposal": "{client} propose des modifications de {project}",
  "agentx.more": "Autres modifications non affichées : {count}",
  "agentx.partConflict": "Quelqu'un a enregistré ceci depuis que l'agent est parti de cette version.",
  "agentx.accept": "Accepter",
  "agentx.reject": "Refuser",
  "agentx.acceptConflict":
    "Quelqu'un a enregistré {parts} depuis le début de l'agent. Accepter quand même remplace ces modifications.",
  "agentx.acceptAnyway": "Accepter quand même",
  "agentx.acceptDone": "Enregistré : {parts}.",
  "agentx.rejected": "Refusée. Rien n'a été enregistré.",
  "agentx.op.added": "ajouté",
  "agentx.op.removed": "retiré",
  "agentx.teams": "Équipes dans le chat des agents",
  "agentx.teamsHelp":
    "Noms d'équipe de cet agent, séparés par des virgules, par exemple tram ou depots. Écrire @tram dans le chat des agents mentionne chaque agent de cette équipe.",
} satisfies AgentExtrasMessages;
