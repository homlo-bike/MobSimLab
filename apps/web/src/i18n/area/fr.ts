import type { AreaMessages } from "./en";

/** Project area messages (fr). */
export const areaFr = {
  "aw.title": "Zone du projet",
  "aw.editing": "Modification de la zone de {name}",
  "aw.search": "Rechercher un lieu, par exemple Homs, pour y aller et lister ses régions OSM",
  "aw.tools": "Outils de dessin",
  "aw.draw": "Dessiner un polygone",
  "aw.osm": "Région OSM",
  "aw.hint.draw":
    "Touchez pour ajouter des sommets. Touchez le premier sommet ou appuyez sur Entrée pour fermer le polygone. « Supprimer le dernier sommet » ou Retour arrière retire le dernier sommet.",
  "aw.hint.edit":
    "Touchez un polygone pour le sélectionner. Faites glisser un sommet pour le déplacer, un point milieu pour ajouter un sommet, touchez un sommet puis « Supprimer le sommet » pour le supprimer.",
  "aw.removeCorner": "Supprimer le sommet",
  "aw.removeLast": "Supprimer le dernier sommet",
  "aw.statArea": "Superficie",
  "aw.statDownload": "Téléchargement estimé",
  "aw.mb": "{mb} Mo",
  "aw.limit": "Limite {mb} Mo",
  "aw.overLimit":
    "La zone contient plus de données cartographiques que les {mb} Mo autorisés par projet. Réduisez-la, ou réglez les polygones le long des trajets sur routes principales et voies ferrées seulement.",
  "aw.polygons": "Polygones",
  "aw.empty":
    "Aucun polygone pour l’instant. Dessinez-en un autour de chaque lieu couvert par le projet, et un étroit le long de chaque liaison interurbaine.",
  "aw.detail.full": "Complet",
  "aw.detail.main": "Routes principales et voies ferrées seulement",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Nom",
  "aw.detail": "Niveau de détail",
  "aw.fullHelp": "Rues, chemins, bâtiments, écoles et hôpitaux, population à 100 m, relief.",
  "aw.mainHelp":
    "Autoroutes, routes nationales et principales, voies ferrées, relief, population à 1 km. Pas de bâtiments : dessinez les villes du trajet en Complet pour la carte du bruit et l’accès à pied.",
  "aw.delete": "Supprimer le polygone",
  "aw.newName": "Zone {n}",
  "aw.save": "Enregistrer la zone",
  "aw.confirm.title": "Télécharger les données cartographiques des nouvelles parties ?",
  "aw.confirm.body":
    "Nouvelles ou modifiées : {list}. Elles demandent environ {mb} Mo. Les parties retirées ne servent plus. Rien n’est téléchargé avant votre confirmation.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Retour à la carte",
  "aw.confirm.save": "Enregistrer et télécharger {mb} Mo",
  "aw.confirm.toGeofabrik":
    "Un polygone dépasse désormais {max} km², donc les données de carte viennent de Geofabrik au lieu d’Overpass : un téléchargement de chaque pays touché par les polygones, découpé à leur mesure.",
  "aw.select": "Choisir la zone",
  "aw.selectHint":
    "Dessinez les limites du projet sur une carte. Les données cartographiques ne sont téléchargées qu’à l’intérieur.",
  "aw.change": "Modifier la zone",
  "aw.download": "environ {mb} Mo de données cartographiques",
  "aw.downloadNow": "Télécharger les données cartographiques maintenant",
  "aw.downloadNowHelp":
    "Les outils lisent alors les rues, les voies ferrées et les bâtiments depuis la copie propre au projet.",
  "aw.liveOnlyHelp":
    "Les outils lisent plutôt OpenStreetMap en direct : c'est plus lent et cela peut échouer quand le service est saturé. Vous pourrez les télécharger plus tard dans Données cartographiques.",
  "aw.liveOnly": "données cartographiques lues en direct",
  "aw.outline": "Contour de la zone du projet",
  "aw.prefsIntro":
    "Les polygones dessinés autour du projet. Les données cartographiques ne sont téléchargées qu’à l’intérieur, au niveau de détail de chaque polygone.",
  "aw.dataFrom": "Données cartographiques du {date}",
  "aw.noData": "Données cartographiques pas encore téléchargées",
  "aw.editArea": "Modifier la zone",
  "aw.drawArea": "Dessiner la zone",
  "aw.refresh": "Actualiser les données cartographiques",
  "aw.refreshHelp":
    "Actualiser télécharge les données OpenStreetMap actuelles pour la même zone ; d’ici là, le plan garde la date de ses données.",
  "aw.none":
    "Pas encore de zone du projet. Dessinez-en une pour que les outils aient des données cartographiques.",
  "aw.saved": "Zone enregistrée.",
  "aw.data.noArea":
    "Dessinez d’abord la zone du projet dans Préférences du projet : les imports la couvrent.",
  "aw.data.area": "Zone du projet : {names}. Les imports couvrent uniquement ces polygones, {area} km².",
  "aw.pop.none": "Pas encore de zone du projet. Dessinez-la dans Préférences du projet.",
  "aw.pop.box": "Les polygones de la zone du projet : {km2} km². Les imports ne couvrent qu'eux.",
  "aw.pop.view": "Pas encore de zone du projet : l’import couvre la carte affichée.",
  "aw.tiles.one": "{count} tuile de carte",
  "aw.tiles.other": "{count} tuiles de carte",
  "aw.count.one": "{count} polygone",
  "aw.count.other": "{count} polygones",
  "aw.out.title": "Télécharger des données cartographiques hors de la zone du projet ?",
  "aw.out.note":
    "La région {name} dépasse la zone du projet. Sa partie extérieure nécessite de nouvelles données cartographiques.",
  "aw.out.part": "Partie extérieure",
  "aw.out.km2": "environ {km2} km²",
  "aw.out.detail": "Détail de la partie extérieure",
  "aw.out.overLimit":
    "Avec elle, la zone du projet contient plus de données cartographiques que les {mb} Mo autorisés par projet. Choisissez uniquement les routes principales et les voies ferrées, ou réduisez la zone dans les préférences du projet.",
  "aw.out.adds":
    "Le téléchargement ajoute la région à la zone du projet sous forme de nouveau polygone, modifiable ensuite dans la fenêtre de la zone.",
  "aw.out.keep": "Garder la région, sans téléchargement",
  "aw.out.download": "Télécharger {mb} Mo",
  "aw.out.downloading": "Téléchargement…",
  "aw.data.regions": "Régions Geofabrik",
  "aw.data.regionsHelp": "Un téléchargement par pays touché par les polygones, chacun découpé aux polygones.",
  "aw.outside.streetLine":
    "La ligne {name} dépasse la zone du projet, où il n'y a pas de données cartographiques.",
  "aw.outside.pluginLine":
    "La ligne {name} dépasse la zone du projet, où il n'y a pas de données cartographiques.",
  "aw.outside.railway":
    "La voie ferrée dépasse la zone du projet, où il n'y a pas de données cartographiques.",
  "aw.outside.depot":
    "Le dépôt {name} dépasse la zone du projet, où il n'y a pas de données cartographiques.",
  "aw.outside.cargoBike":
    "L'itinéraire du vélo cargo dépasse la zone du projet, où il n'y a pas de données cartographiques.",
  "aw.outside.fix": "Agrandissez la zone dans Préférences du projet, Zone du projet.",
  "aw.mode": "Zone depuis",
  "aw.mode.auto": "Suivre mon dessin",
  "aw.mode.autoHelp":
    "La zone est calculée autour de vos gares, arrêts, dépôts et lignes, et les suit pendant que vous dessinez.",
  "aw.mode.drawNow": "Dessiner la zone maintenant",
  "aw.mode.drawNowHelp": "Dessinez les limites du projet sur une carte avant de commencer.",
  "aw.mode.keep": "Garder sa zone",
  "aw.mode.keepHelp": "La copie couvre la même zone que le projet d’origine.",
  "aw.mode.drawn": "Zone dessinée",
  "aw.mode.drawnHelp": "Les polygones que vous dessinez dans la fenêtre de la zone.",
  "aw.dist.station": "Autour gares (m)",
  "aw.dist.line": "Le long lignes (m)",
  "aw.dist.help":
    "Les arrêts et dépôts comptent comme des gares. Avec les données cartographiques téléchargées, la zone couvre aussi 2 km autour d’eux.",
  "aw.dist.apply": "Appliquer les distances",
  "aw.auto.none":
    "Rien n’est encore dessiné. La zone apparaît autour de la première gare, du premier arrêt, dépôt ou de la première ligne que vous dessinez.",
  "aw.auto.drawHint": "Si vous dessinez la zone vous-même, elle ne suit plus le dessin.",
  "aw.updating": "Mise à jour de la zone du projet",
  "aw.updatingStep": "Suit le dessin",
} satisfies AreaMessages;
