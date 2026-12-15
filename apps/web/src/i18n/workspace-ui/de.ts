import type { WorkspaceUiMessages } from "./en";

/** Top bar, checks and Settings messages (de). */
export const workspaceUiDe = {
  "checks.menu": "Prüfungen",
  "checks.menuCount": "Prüfungen: {errors} Fehler, {warnings} Warnungen",
  "checks.title": "Prüfungen aller Modi",
  "checks.none":
    "Noch nichts zu prüfen. Zeichnen Sie eine Linie, eine Bahnstrecke oder ein Depot, dann erscheinen die Prüfungen hier.",
  "checks.filter.all": "Alle",
  "checks.filter.error": "Fehler",
  "checks.filter.warning": "Warnungen",
  "checks.noErrors": "Keine Fehler",
  "checks.noWarnings": "Keine Warnungen",
  "fix.setRadius": "Radius {radius} setzen",
  "fix.widenAll": "Alle Bögen aufweiten",
  "fix.showPoint": "Punkt zeigen",
  "fix.showSteepest": "Steilsten Teil zeigen",
  "fix.makeElevated": "Hochlage machen",
  "fix.makeUnderground": "Tunnel machen",
  "fix.advice.rampLength":
    "Verlängern Sie das Gleis oder verlegen Sie den Ebenenwechsel weiter von seinem Ende weg.",
  "fix.advice.stationGround":
    "Legen Sie die Station in Hochlage oder in einen Tunnel, oder passen Sie die Straße an.",
  "fix.setStorage": "Als Abstellgleis setzen",
  "fix.deleteTrack": "Gleis löschen",
  "fix.selectTrack": "Gleis auswählen",
  "fix.removeExtraPoints": "Überzählige Punkte entfernen",
  "fix.addChangeover": "Systemwechselpunkt hinzufügen",
  "fix.matchLevel": "Ebene des Anschlusses angleichen",
  "fix.deleteChangeover": "Systemwechselpunkt löschen",
  "fix.advice.joinStorage": "Verbinden Sie sein Bahnhofsgleis mit einem Streckengleis.",
  "fix.advice.sameGauge": "Verbinden Sie ein Gleis derselben Spurweite.",
  "fix.lengthenPlatform": "Bahnsteig auf {length} verlängern",
  "fix.selectStation": "Station auswählen",
  "fix.selectSwitch": "Weiche auswählen",
  "fix.selectSignal": "Signal auswählen",
  "fix.makeMainSignal": "Zum Hauptsignal machen",
  "fix.deleteSignal": "Signal löschen",
  "fix.advice.diamondFlat": "Ändern Sie den Kreuzungswinkel, oder legen Sie ein Gleis auf eine andere Ebene.",
  "fix.moveTo": "Move to {street}",
  "fix.moveBack": "Move back {distance}",
  "fix.lengthenStop": "Lengthen stop to {length}",
  "fix.setKerb": "Set kerb to {height}",
  "checks.lastOpened": "Stand beim letzten Öffnen",
  "checks.ruleDetail": "Regel: {rule} · {cite}",
  "checkRule.stop_spacing": "Haltestellenabstand",
  "checkRule.stop_near_junction": "Haltestelle kurz vor einer Kreuzung",
  "checks.customGroup": "Eigene Regeln",
  "checks.customMin": "{rule}: {what} ist {value}, weniger als das Minimum von {limit}.",
  "checks.customMax": "{rule}: {what} ist {value}, mehr als das Maximum von {limit}.",
  "checkRule.brt_corridor": "Anlage des BRT-Korridors",
  "checks.brtSide":
    "{line}: Die Busspur liegt am Fahrbahnrand, wo abbiegender und parkender Verkehr und Lieferungen stören. Der BRT Standard bewertet eine Busspur in Straßenmitte am besten.",
  "checks.brtNoPassing":
    "{line}: Die Stationen haben keine Überholspur, sodass ein Bus am Bahnsteig die folgenden aufhält und Expresslinien nicht überholen können. Der BRT Standard empfiehlt Überholspuren an Stationen.",
  "checkRule.stop_length": "Haltestellenlänge für ihre Halteplätze",
  "checkRule.step_free_stops": "Stufenloses Einsteigen an Haltestellen",
  "checks.stopShort":
    "{line}: Haltestelle {stop} ist {length} lang, aber {areas} Halteplätze für Fahrzeuge von {vehicle} brauchen {need}. Busse stauen sich in der Spur hinter der Haltestelle.",
  "checks.stopStepUp":
    "{line}: Haltestelle {stop}: Der Bord ist {kerb} hoch, der Fahrzeugboden {floor}, eine Stufe von {step} nach oben, mehr als {limit}. Erhöhen Sie den Bord für stufenloses Einsteigen.",
  "checks.stopStepDown":
    "{line}: Haltestelle {stop}: Der Bord ist {kerb} hoch, {step} über dem Fahrzeugboden von {floor}, mehr als {limit}. Senken Sie den Bord, sonst lassen sich die Türen nicht darüber öffnen.",
  "checkRule.platform_width": "Bahnsteigbreite",
  "checkRule.platform_alignment": "Bahnsteige in Bögen oder Neigungen",
  "checks.platformWidthSide":
    "{mode}: Seitenbahnsteige sind {width} breit, schmaler als das Minimum von {min} ({stations}). Wartende drängen sich im Gefahrenbereich an der Kante. Verbreitern Sie sie in den Entwurfsregeln.",
  "checks.platformWidthIsland":
    "{mode}: Mittelbahnsteige sind {width} breit, schmaler als das Minimum von {min} ({stations}). Wartende drängen sich in den Gefahrenbereichen an den Kanten. Verbreitern Sie sie in den Entwurfsregeln.",
  "checkRule.transfer_walk": "Umsteigeweg",
  "checks.transferWalk":
    "{a} und {b} kreuzen sich, aber ihre nächsten Haltestellen, {from} und {to}, liegen {distance} auseinander, weiter als {limit}: Umsteigende laufen weit. Legen Sie eine Haltestelle jeder Linie nahe der Kreuzung an.",
  "checks.spacingShort":
    "{line}: Die Haltestellen {from} und {to} liegen {distance} auseinander, näher als der kürzeste Abstand von {limit}.",
  "checks.spacingLong":
    "{line}: Die Haltestellen {from} und {to} liegen {distance} auseinander, weiter als der längste Abstand von {limit}.",
  "checkRule.curve_radius": "Bogenhalbmesser",
  "checkRule.gradient": "Größte Längsneigung",
  "checkRule.platform_length": "Bahnsteiglänge für den längsten Zug",
  "checkRule.track_clearance": "Abstand zwischen Gleisen",
  "checkRule.switch_placement": "Weichen auf geradem, ebenem Gleis",
  "checkRule.signal_spacing": "Signalabstand und Bremsweg",
  "checkRule.level_crossings": "Bahnübergänge",
  "checkRule.terminus_turnback": "Wenden an den Linienenden",
  "checkRule.stabling_length": "Länge der Abstellgleise",
  "checkRule.street_running": "Straßenbahnen im Straßenverkehr",
  "checkRule.cycling_and_rails": "Radfahrende und Straßenbahnschienen",
  "checkRule.dedicated_lanes": "Busse im Straßenverkehr",
  "checkRule.line_directness": "Direkte Linienführung",
  "checkRule.swept_path": "Schleppkurve an Abbiegungen und Haltestellen",
  "checks.streetLine": "Straßenlinie · {name}",
  "checks.railway": "Bahn",
  "checks.depot": "Depot · {name}",
  "undo.undo": "Rückgängig",
  "undo.redo": "Wiederholen",
  "tour.checks.title": "Prüfungen",
  "tour.checks.body":
    "Die Glocke listet die Prüfungen aller Modi auf, Fehler zuerst: Straßenlinien, Bahn, Depots und die Linien der Plugins. Wählen Sie eine aus, um zu sehen, wo sie liegt.",
  "settings.serverTab": "Server",
  "settings.server.local":
    "MobSimLab läuft auf diesem Computer. Sie können diese App stattdessen mit einem MobSimLab-Server verbinden, der im Hintergrund läuft, etwa dem Docker-Server.",
  "settings.server.address": "Serveradresse",
  "settings.server.connect": "Verbinden",
  "settings.server.note":
    "Die App prüft den Server und fragt vor dem Wechsel nach. Projekte auf diesem Computer bleiben hier: Übertragen Sie sie als .mslab-Dateien. Zurückwechseln können Sie in den Einstellungen der App (⌘, oder Strg+,).",
  "checks.emptyLines": "Empty street lines",
  "checks.emptyLine": "{name} has no points. Draw its route, or delete the line.",
} satisfies WorkspaceUiMessages;
