import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (es). */
export const workspaceUiEs = {
  "checks.menu": "Comprobaciones",
  "checks.menuCount": "Comprobaciones: {errors} errores, {warnings} avisos",
  "checks.title": "Comprobaciones de todos los modos",
  "checks.none":
    "Aún no hay nada que comprobar. Dibuje una línea, un ferrocarril o un depósito y sus comprobaciones aparecerán aquí.",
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
  "checks.lastOpened": "según la última vez abierto",
  "checks.ruleDetail": "Regla: {rule} · {cite}",
  "checkRule.stop_spacing": "Distancia entre paradas",
  "checkRule.stop_near_junction": "Parada justo antes de un cruce",
  "checks.customGroup": "Reglas propias",
  "checks.customMin": "{rule}: {what} es {value}, menos que el mínimo de {limit}.",
  "checks.customMax": "{rule}: {what} es {value}, más que el máximo de {limit}.",
  "checkRule.brt_corridor": "Trazado del corredor BRT",
  "checks.brtSide":
    "{line}: el carril bus va junto a los bordillos, donde estorban los giros, el estacionamiento y las entregas. El BRT Standard puntúa mejor un carril en el centro de la calzada.",
  "checks.brtNoPassing":
    "{line}: las estaciones no tienen carril de adelantamiento, así que un autobús en el andén retiene a los de detrás y los servicios exprés no pueden adelantar. El BRT Standard recomienda carriles de adelantamiento en las estaciones.",
  "checkRule.stop_length": "Longitud de la parada para sus zonas de carga",
  "checkRule.step_free_stops": "Subida sin escalón en las paradas",
  "checks.stopShort":
    "{line}: la parada {stop} mide {length}, pero {areas} zonas de carga para vehículos de {vehicle} necesitan {need}. Los autobuses esperan en el carril detrás de la parada.",
  "checks.stopStepUp":
    "{line}: parada {stop}: el bordillo mide {kerb} y el piso del vehículo {floor}, un escalón de subida de {step}, más de {limit}. Eleve el bordillo para subir sin escalón.",
  "checks.stopStepDown":
    "{line}: parada {stop}: el bordillo mide {kerb}, {step} por encima del piso del vehículo de {floor}, más de {limit}. Baje el bordillo, o las puertas no podrán abrirse sobre él.",
  "checkRule.platform_width": "Anchura del andén",
  "checkRule.platform_alignment": "Andenes en curva o en pendiente",
  "checks.platformWidthSide":
    "{mode}: los andenes laterales miden {width}, menos que el mínimo de {min} ({stations}). Quien espera se agolpa en la zona de peligro del borde. Ensánchelos en Reglas de diseño.",
  "checks.platformWidthIsland":
    "{mode}: los andenes centrales miden {width}, menos que el mínimo de {min} ({stations}). Quien espera se agolpa en las zonas de peligro de los bordes. Ensánchelos en Reglas de diseño.",
  "checkRule.transfer_walk": "Recorrido a pie de trasbordo",
  "checks.transferWalk":
    "{a} y {b} se cruzan, pero sus paradas más cercanas, {from} y {to}, están a {distance}, más de {limit}: quien hace trasbordo camina mucho. Ponga una parada de cada línea cerca del cruce.",
  "checks.spacingShort":
    "{line}: las paradas {from} y {to} están a {distance}, más cerca que la distancia mínima de {limit}.",
  "checks.spacingLong":
    "{line}: las paradas {from} y {to} están a {distance}, más lejos que la distancia máxima de {limit}.",
  "checkRule.curve_radius": "Radio de curva",
  "checkRule.gradient": "Pendiente máxima",
  "checkRule.platform_length": "Longitud de andén para el tren más largo",
  "checkRule.track_clearance": "Distancia entre vías",
  "checkRule.switch_placement": "Desvíos en vía recta y horizontal",
  "checkRule.signal_spacing": "Separación de señales y distancia de frenado",
  "checkRule.level_crossings": "Pasos a nivel",
  "checkRule.terminus_turnback": "Maniobra de retorno en los extremos de línea",
  "checkRule.stabling_length": "Longitud de las vías de apartado",
  "checkRule.street_running": "Tranvías en el tráfico viario",
  "checkRule.cycling_and_rails": "Ciclistas y carriles del tranvía",
  "checkRule.dedicated_lanes": "Autobuses en el tráfico viario",
  "checkRule.line_directness": "Recorrido directo",
  "checkRule.swept_path": "Barrido en giros y paradas",
  "checks.streetLine": "Línea de calle · {name}",
  "checks.railway": "Ferrocarril",
  "checks.depot": "Depósito · {name}",
  "undo.undo": "Deshacer",
  "undo.redo": "Rehacer",
  "tour.checks.title": "Comprobaciones",
  "tour.checks.body":
    "La campana muestra las comprobaciones de todos los modos, primero los errores: líneas de calle, ferrocarril, depósitos y líneas de los complementos. Elija una para ver dónde está.",
  "settings.serverTab": "Servidor",
  "settings.server.local":
    "MobSimLab se ejecuta en este equipo. En su lugar, puede conectar esta aplicación a un servidor MobSimLab que funcione en segundo plano, como el servidor Docker.",
  "settings.server.address": "Dirección del servidor",
  "settings.server.connect": "Conectar",
  "settings.server.note":
    "La aplicación comprueba el servidor y pregunta antes de cambiar. Los proyectos de este equipo se quedan aquí: muévalos guardándolos como archivos .mslab. Puede volver en los Ajustes de la aplicación (⌘, o Ctrl+,).",
} satisfies WorkspaceUiMessages;
