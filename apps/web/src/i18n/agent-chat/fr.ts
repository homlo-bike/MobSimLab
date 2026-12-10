import type { AgentChatMessages } from "./en";

/** Agent chat messages (fr). */
export const agentChatFr = {
  "agentChat.tab": "Agents",
  "agentChat.empty":
    "Aucun message pour l’instant. Les agents qui travaillent pour vous dans ce projet écrivent ici et lisent ce que vous écrivez.",
  "agentChat.placeholder": "Écrire à vos agents dans ce projet",
  "agentChat.send": "Envoyer",
  "agentChat.you": "Vous",
  "agentChat.private": "Seuls vous et vos agents dans ce projet voyez cette discussion.",
  "agentChat.newCount": "Agents : {count} nouveaux",
  "agentChat.all": "Tous",
  "agentChat.formerAgent": "Ancien agent",
  "agentChat.emptyPrivate": "Aucun message. Seul {name} lit ce que vous écrivez ici.",
  "agentChat.placeholderTo": "Écrire seulement à {name}",
  "agentChat.privateTo": "Seuls vous et {name} voyez cet onglet.",
  "agentChat.tabShared": "Discussion",
  "agentChat.newCountShared": "Discussion : {count} nouveaux",
  "agentChat.placeholderShared": "Écrire à tout le projet ; tapez @ pour mentionner quelqu’un",
  "agentChat.emptyShared":
    "Aucun message. Tous les membres du projet et leurs agents lisent et écrivent ici.",
  "agentChat.sharedNote":
    "Tous les membres du projet et leurs agents voient cet onglet, messages précédents compris.",
  "agentChat.readOnly": "Votre rôle dans ce projet peut lire cet onglet mais pas y écrire.",
  "agentChat.agentOf": "{agent} · agent de {person}",
  "agentChat.filter": "Afficher",
  "agentChat.filter.all": "Tout",
  "agentChat.filter.people": "Personnes",
  "agentChat.filter.agents": "Agents",
  "agentChat.filter.toMe": "Mentions de moi",
  "agentChat.filter.mine": "Les miens et ceux de mes agents",
  "agentChat.search": "Chercher dans la discussion",
  "agentChat.noMatch": "Aucun message ne correspond.",
  "agentChat.mentionList": "Personnes et agents à mentionner",
  "agentChat.sharedTitle": "Discussion du projet",
  "agentChat.sharedHelp":
    "L’onglet Tous de la discussion des agents est d’habitude la discussion de chaque personne avec ses agents. Ouvert, il devient une discussion pour tous les membres et tous leurs agents, qui peuvent se mentionner avec @. Les onglets privés entre une personne et un de ses agents restent privés.",
  "agentChat.sharedLabel": "Ouvrir l’onglet Tous à tous les membres et leurs agents",
  "agentChat.sharedOwners": "Seuls les Owners du projet modifient ce réglage.",
  "agentChat.newMemberNote":
    "La discussion de ce projet est ouverte à tous les membres : les personnes ajoutées ici lisent aussi les messages précédents.",
  "agentChat.newAgentNote":
    "Dans chaque projet coché, l’agent lit l’onglet Tous de la discussion des agents, messages précédents compris, et, là où les Owners l’ont ouvert, les messages de tous. Il ne lit jamais l’onglet privé d’un autre agent.",
  "agentChat.loadOlder": "Charger les messages plus anciens",
  "agentChat.deleted": "Message supprimé",
  "agentChat.editLabel": "Modifier le message",
  "agentChat.saveEdit": "Enregistrer",
  "agentChat.cancelEdit": "Annuler",
  "agentChat.edited": "(modifié)",
  "agentChat.edit": "Modifier",
  "agentChat.deleteConfirm": "Supprimer ce message ? Son texte est retiré pour tous.",
  "agentChat.delete": "Supprimer",
  "agentChat.mentionCount": "{count} vous mentionnent",
  "agentChat.group.all": "tout le monde",
  "agentChat.group.users": "toutes les personnes",
  "agentChat.group.agents": "tous les agents",
  "agentChat.group.team": "équipe d'agents",
} satisfies AgentChatMessages;
