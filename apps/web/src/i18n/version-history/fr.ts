import type { VersionHistoryMessages } from "./en";

/** Version history messages (fr). */
export const versionHistoryFr = {
  "history.title": "Historique des versions",
  "history.kept":
    "Chaque enregistrement est conservé : tout pendant 24 heures, puis un par heure pendant une semaine, puis un par jour pendant 90 jours.",
  "history.part": "Partie",
  "history.version": "Version {n}",
  "history.current": "Actuelle",
  "history.agent": "{name} (agent)",
  "history.stations": "Stations : {n}",
  "history.tracks": "Voies : {n}",
  "history.km": "Km de voie : {n}",
  "history.lines": "Lignes : {n}",
  "history.restoredFrom": "Restaurée depuis la version {n}",
  "history.preview": "Voir sur la carte",
  "history.restore": "Restaurer",
  "history.restored": "La version {n} a été restaurée comme version {m}.",
  "history.clash": "Quelqu'un vient d'enregistrer cette partie. Réessayez.",
  "history.unsaved":
    "Vos dernières modifications sont encore en cours d'enregistrement. Réessayez dans un instant.",
  "history.empty": "Aucune version conservée pour l'instant.",
  "history.more": "Afficher les versions plus anciennes",
  "history.previewing":
    "La version {n} du {when} est affichée en violet sur la carte. Le projet n'est pas modifié.",
  "history.back": "Retour à l'historique",
  "history.closePreview": "Fermer l'aperçu",
  "history.bigRemoval":
    "Cette modification supprime {removed} des {total} stations, voies et aiguillages du réseau ferré. Elle n'est enregistrée que lorsque vous choisissez.",
  "history.saveAnyway": "Enregistrer quand même",
  "history.deleteOlder": "Supprimer anciennes versions",
  "history.deleteOlderAsk": "Supprimer toutes les versions sauf l'actuelle ? Cette action est irréversible.",
  "history.deletedOlder": "{n} anciennes versions ont été supprimées.",
} satisfies VersionHistoryMessages;
