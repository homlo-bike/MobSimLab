import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (es). */
export const workspaceUiEs = {
  "checks.menu": "Comprobaciones",
  "checks.menuCount": "Comprobaciones: {errors} errores, {warnings} avisos",
  "checks.title": "Comprobaciones de todos los modos",
  "checks.none":
    "Aún no hay nada que comprobar. Dibuje una línea, un ferrocarril o un depósito y sus comprobaciones aparecerán aquí.",
  "checks.lastOpened": "según la última vez abierto",
  "checks.ruleDetail": "Regla: {rule} · {cite}",
  "checkRule.stop_spacing": "Distancia entre paradas",
  "checkRule.stop_near_junction": "Parada justo antes de un cruce",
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
