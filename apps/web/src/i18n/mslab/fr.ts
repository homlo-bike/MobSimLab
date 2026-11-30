import type { MslabMessages } from "./en";

/** .mslab project file messages (fr). */
export const mslabFr = {
  "menu.saveMslab": "Enregistrer en fichier .mslab",
  "home.openMslab": "Ouvrir un fichier .mslab",
  "home.openingMslab": "Ouverture du fichier…",
  "home.openedMslab": "« {name} » ouvert comme nouveau projet.",
  "home.leftOut": "Non repris : {list}",
  "mslab.body":
    "Enregistre les dessins, préférences, scénarios et plugins du projet dans un fichier que vous pouvez rouvrir dans n’importe quel MobSimLab.",
  "mslab.runs": "Inclure les simulations enregistrées (fichier plus volumineux)",
  "mslab.map":
    "Inclure les données cartographiques pour la visionneuse statique : rues, bâtiments, population et chiffres du pays de la zone du projet (fichier plus lourd ; peut prendre quelques minutes)",
  "static.empty":
    "Ce site ne contient pas encore de projet. Placez des fichiers .mslab dans son dossier projects et lancez tools/add-projects.mjs.",
  "mslab.save": "Enregistrer le fichier",
  "savedFiles.title": "Fichiers de projet enregistrés",
  "savedFiles.intro":
    "Choisissez ce que contient un fichier .mslab enregistré. Un projet ouvert depuis le fichier utilise ces données tout de suite. Les tailles sont avant compression du fichier.",
  "savedFiles.refresh": "Actualiser",
  "savedFiles.loadFailed": "Les tailles n’ont pas pu être chargées.",
  "savedFiles.whenSaving": "Créé à l’enregistrement du fichier",
  "savedFiles.none": "Aucune pour l’instant",
  "savedFiles.from": "Source : {source}",
  "savedFiles.at": "Dernière mise à jour {date}",
  "savedFiles.update": "Mettre à jour",
  "savedFiles.updateOf": "Mettre à jour {name}",
  "savedFiles.always": "Toujours enregistré",
  "savedFiles.later": "Pas encore enregistré dans les fichiers : prévu dans une mise à jour ultérieure",
  "savedFiles.include": "Inclure {name} dans les fichiers enregistrés",
  "savedFiles.total": "Enregistré dans les fichiers maintenant : {size} avant compression",
  "savedFiles.design": "Dessins et réglages",
  "savedFiles.vehicles": "Véhicules propres et flotte",
  "savedFiles.processed": "Résultats calculés (horaires, tableaux, SIG, schéma)",
  "savedFiles.runs": "Simulations et calculs de demande (avec matrices OD)",
  "savedFiles.comments": "Commentaires et fils de discussion",
  "savedFiles.history": "Historique des modifications",
  "savedFiles.osm": "Données OpenStreetMap de la zone du projet",
  "savedFiles.liveTiles": "Tuiles de carte récupérées en direct par les outils",
  "savedFiles.elevation": "Altitude",
  "savedFiles.population": "Population",
  "savedFiles.uploads": "Vos fichiers de carte, d’altitude et de population importés",
  "savedFiles.facts": "Données du lieu (pays, jours fériés, climat)",
  "savedFiles.economy": "Données économiques (Banque mondiale)",
  "savedFiles.otherFetched": "Autres données récupérées (vélos partagés, profondeurs d’eau, lieux)",
  "savedFiles.viewerMap": "Données cartographiques pour la visionneuse statique",
  "mslab.results": "Inclure les résultats calculés par les outils (le projet s’ouvre sans les recalculer)",
  "mslab.vehicles": "Inclure les véhicules propres et la flotte du projet",
  "mslab.fromPrefs": "Ces choix partent de Préférences du projet → Fichiers de projet enregistrés.",
  "mslab.comments": "Inclure les commentaires et leurs fils de discussion",
  "mslab.history": "Inclure l’historique des valeurs modifiées",
  "mslab.fetched":
    "Inclure les données téléchargées (tuiles de carte, altitude, population, chiffres du climat et de l'économie), selon le choix fait dans les préférences du projet",
  "mslab.fromFile": "du fichier de projet",
  "missingData.title": "Données absentes du fichier",
  "missingData.body":
    "« {name} » a été ouvert sans les données ci-dessous. Rien n’est téléchargé tant que vous ne le demandez pas. Télécharger ouvre le projet à l’endroit où vous lancez le téléchargement.",
  "missingData.download": "Télécharger",
  "missingData.downloadOf": "Télécharger {name}",
  "missingData.later": "Pas maintenant",
  "missingData.tooLarge":
    "Le fichier dépasse les {max} que ce MobSimLab ouvre ; il a donc été ouvert sans : {list}.",
} satisfies MslabMessages;
