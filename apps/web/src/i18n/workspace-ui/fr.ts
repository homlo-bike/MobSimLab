import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (fr). */
export const workspaceUiFr = {
  "checks.menu": "Vérifications",
  "checks.menuCount": "Vérifications : {errors} erreurs, {warnings} avertissements",
  "checks.title": "Vérifications de tous les modes",
  "checks.none":
    "Rien à vérifier pour l’instant. Dessinez une ligne, une voie ferrée ou un dépôt et ses vérifications apparaîtront ici.",
  "checks.filter.all": "All",
  "checks.filter.error": "Errors",
  "checks.filter.warning": "Warnings",
  "checks.noErrors": "No errors",
  "checks.noWarnings": "No warnings",
  "fix.setRadius": "Set radius {radius}",
  "fix.widenAll": "Widen all curves",
  "fix.showPoint": "Show point",
  "fix.showSteepest": "Show steepest part",
  "fix.makeElevated": "Make elevated",
  "fix.makeUnderground": "Make underground",
  "fix.advice.rampLength": "Lengthen the track, or move the level change further from its end.",
  "fix.advice.stationGround": "Make the station elevated or underground, or regrade the street.",
  "fix.setStorage": "Set to storage",
  "fix.deleteTrack": "Delete track",
  "fix.selectTrack": "Select track",
  "fix.removeExtraPoints": "Remove extra points",
  "fix.addChangeover": "Add changeover point",
  "fix.matchLevel": "Match joined level",
  "fix.deleteChangeover": "Delete changeover point",
  "fix.advice.joinStorage": "Join its station track to a running track.",
  "fix.advice.sameGauge": "Join a track of the same gauge.",
  "checks.lastOpened": "état à la dernière ouverture",
  "checks.ruleDetail": "Règle : {rule} · {cite}",
  "checkRule.stop_spacing": "Interdistance des arrêts",
  "checkRule.stop_near_junction": "Arrêt juste avant un carrefour",
  "checks.customGroup": "Vos propres règles",
  "checks.customMin": "{rule} : {what} vaut {value}, moins que le minimum de {limit}.",
  "checks.customMax": "{rule} : {what} vaut {value}, plus que le maximum de {limit}.",
  "checkRule.brt_corridor": "Aménagement du corridor BHNS",
  "checks.brtSide":
    "{line} : le site propre longe les trottoirs, où gênent les véhicules qui tournent ou stationnent et les livraisons. Le BRT Standard note le mieux un site propre au milieu de la chaussée.",
  "checks.brtNoPassing":
    "{line} : les stations n'ont pas de voie de dépassement, donc un bus à quai retient ceux qui suivent et les services express ne peuvent pas doubler. Le BRT Standard recommande des voies de dépassement aux stations.",
  "checkRule.stop_length": "Longueur de l'arrêt pour ses postes à quai",
  "checkRule.step_free_stops": "Montée de plain-pied aux arrêts",
  "checks.stopShort":
    "{line} : l'arrêt {stop} mesure {length}, mais {areas} postes à quai pour des véhicules de {vehicle} demandent {need}. Les bus attendent dans la voie derrière l'arrêt.",
  "checks.stopStepUp":
    "{line} : arrêt {stop} : la bordure fait {kerb} et le plancher {floor}, une marche à monter de {step}, plus de {limit}. Rehaussez la bordure pour monter de plain-pied.",
  "checks.stopStepDown":
    "{line} : arrêt {stop} : la bordure fait {kerb}, {step} au-dessus du plancher de {floor}, plus de {limit}. Abaissez la bordure, sinon les portes ne peuvent pas s'ouvrir au-dessus.",
  "checkRule.platform_width": "Largeur de quai",
  "checkRule.platform_alignment": "Quais en courbe ou en pente",
  "checks.platformWidthSide":
    "{mode} : les quais latéraux font {width} de large, moins que le minimum de {min} ({stations}). Les voyageurs en attente se pressent dans la zone dangereuse du bord. Élargissez-les dans Règles de conception.",
  "checks.platformWidthIsland":
    "{mode} : les quais centraux font {width} de large, moins que le minimum de {min} ({stations}). Les voyageurs en attente se pressent dans les zones dangereuses des bords. Élargissez-les dans Règles de conception.",
  "checkRule.transfer_walk": "Marche de correspondance",
  "checks.transferWalk":
    "{a} et {b} se croisent, mais leurs arrêts les plus proches, {from} et {to}, sont à {distance}, plus de {limit} : la correspondance oblige à marcher loin. Placez un arrêt de chaque ligne près du croisement.",
  "checks.spacingShort":
    "{line} : les arrêts {from} et {to} sont à {distance}, plus proches que l'interdistance minimale de {limit}.",
  "checks.spacingLong":
    "{line} : les arrêts {from} et {to} sont à {distance}, plus éloignés que l'interdistance maximale de {limit}.",
  "checkRule.curve_radius": "Rayon de courbe",
  "checkRule.gradient": "Déclivité maximale",
  "checkRule.platform_length": "Longueur de quai pour le train le plus long",
  "checkRule.track_clearance": "Distance entre les voies",
  "checkRule.switch_placement": "Aiguillages sur voie droite et de niveau",
  "checkRule.signal_spacing": "Espacement des signaux et distance de freinage",
  "checkRule.level_crossings": "Passages à niveau",
  "checkRule.terminus_turnback": "Retournement en bout de ligne",
  "checkRule.stabling_length": "Longueur des voies de garage",
  "checkRule.street_running": "Tramways dans la circulation routière",
  "checkRule.cycling_and_rails": "Cyclistes et rails de tramway",
  "checkRule.dedicated_lanes": "Bus dans la circulation routière",
  "checkRule.line_directness": "Itinéraire direct",
  "checkRule.swept_path": "Girations aux virages et aux arrêts",
  "checks.streetLine": "Ligne routière · {name}",
  "checks.railway": "Voie ferrée",
  "checks.depot": "Dépôt · {name}",
  "undo.undo": "Annuler",
  "undo.redo": "Rétablir",
  "tour.checks.title": "Vérifications",
  "tour.checks.body":
    "La cloche liste les vérifications de tous les modes, erreurs d’abord : lignes routières, voie ferrée, dépôts et lignes des extensions. Choisissez-en une pour voir où elle se trouve.",
  "settings.serverTab": "Serveur",
  "settings.server.local":
    "MobSimLab fonctionne sur cet ordinateur. Vous pouvez plutôt connecter cette application à un serveur MobSimLab qui tourne en arrière-plan, comme le serveur Docker.",
  "settings.server.address": "Adresse du serveur",
  "settings.server.connect": "Se connecter",
  "settings.server.note":
    "L’application vérifie le serveur et demande avant de basculer. Les projets de cet ordinateur restent ici : déplacez-les en les enregistrant en fichiers .mslab. Vous pouvez revenir dans les Réglages de l’application (⌘, ou Ctrl+,).",
} satisfies WorkspaceUiMessages;
