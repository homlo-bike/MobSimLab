import type { DataLimitsMessages } from "./en";

/** Messages of Administration → Data limits (fr). */
export const dataLimitsFr = {
  "dl.tab": "Limites de données",
  "dl.intro":
    "Taille maximale d'une zone de projet, de ses données cartographiques et des fichiers envoyés ; une modification s'applique tout de suite, sans redémarrage. Les limites qui protègent le serveur lui-même, comme la mémoire et les délais, restent dans les réglages du serveur.",
  "dl.osmMaxAreaKm2": "Zone import OSM",
  "dl.osmPbfMaxMb": "Taille fichier OSM",
  "dl.areaMaxMb": "Données zone projet",
  "dl.demMaxAreaKm2": "Zone import altitude",
  "dl.demUploadMaxMb": "Taille fichier altitude",
  "dl.populationMaxAreaKm2": "Zone import population",
  "dl.populationUploadMb": "Taille fichier population",
  "dl.mslabMaxMb": "Taille fichier projet",
  "dl.unitKm2": "km²",
  "dl.unitMb": "Mo",
  "dl.inForceOwn": "En vigueur : {value} {unit}, réglé ici.",
  "dl.inForceDefault": "En vigueur : {value} {unit}, la valeur par défaut du serveur.",
  "dl.serverDefault": "Par défaut du serveur : {value} ({env}).",
  "dl.range": "Autorisé : de {min} à {max}.",
  "dl.emptyHint":
    "Laissez un champ vide pour utiliser la valeur par défaut du serveur. Un pays entier en détail complet demande des dizaines de gigaoctets : dessinez les corridors en « Routes principales et voies ferrées seulement ».",
} satisfies DataLimitsMessages;
