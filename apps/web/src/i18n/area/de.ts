import type { AreaMessages } from "./en";

/** Project area messages (de). */
export const areaDe = {
  "aw.title": "Projektgebiet",
  "aw.editing": "Gebiet von {name} bearbeiten",
  "aw.search": "Ort suchen, z. B. Homs, um dorthin zu gehen und seine OSM-Gebiete aufzulisten",
  "aw.tools": "Zeichenwerkzeuge",
  "aw.draw": "Polygon zeichnen",
  "aw.osm": "OSM-Gebiet",
  "aw.hint.draw":
    "Tippen Sie, um Ecken zu setzen. Tippen Sie auf die erste Ecke oder drücken Sie die Eingabetaste, um das Polygon zu schließen. „Letzte Ecke entfernen“ oder die Rücktaste nimmt die letzte Ecke zurück.",
  "aw.hint.edit":
    "Tippen Sie auf ein Polygon, um es auszuwählen. Ziehen Sie eine Ecke, um sie zu verschieben, ziehen Sie einen Mittelpunkt, um eine Ecke hinzuzufügen, tippen Sie auf eine Ecke und wählen Sie „Ecke entfernen“, um sie zu entfernen.",
  "aw.removeCorner": "Ecke entfernen",
  "aw.removeLast": "Letzte Ecke entfernen",
  "aw.statArea": "Fläche",
  "aw.statDownload": "Geschätzter Download",
  "aw.mb": "{mb} MB",
  "aw.limit": "Grenze {mb} MB",
  "aw.overLimit":
    "Das Gebiet enthält mehr Kartendaten als die {mb} MB, die ein Projekt haben darf. Verkleinern Sie es oder stellen Sie Polygone entlang von Strecken auf „Nur Hauptstraßen und Bahnstrecken“.",
  "aw.polygons": "Polygone",
  "aw.empty":
    "Noch keine Polygone. Zeichnen Sie eines um jeden Ort, den das Projekt abdeckt, und ein schmales entlang jeder Fernverbindung.",
  "aw.detail.full": "Vollständig",
  "aw.detail.main": "Nur Hauptstraßen und Bahnstrecken",
  "aw.polyLine": "{detail} · {area} km²",
  "aw.name": "Name",
  "aw.detail": "Detailgrad",
  "aw.fullHelp": "Straßen, Wege, Gebäude, Schulen und Krankenhäuser, Bevölkerung in 100 m, Gelände.",
  "aw.mainHelp":
    "Autobahnen, Fern- und Hauptstraßen, Bahnstrecken, Gelände, Bevölkerung in 1 km. Keine Gebäude: Zeichnen Sie Orte entlang der Strecke als „Vollständig“ für die Lärmkarte und die Fußwege.",
  "aw.delete": "Polygon löschen",
  "aw.newName": "Gebiet {n}",
  "aw.save": "Gebiet speichern",
  "aw.confirm.title": "Kartendaten für die neuen Teile herunterladen?",
  "aw.confirm.body":
    "Neu oder geändert: {list}. Sie brauchen etwa {mb} MB. Entfernte Teile werden nicht mehr genutzt. Es wird nichts heruntergeladen, bevor Sie bestätigen.",
  "aw.confirm.item": "{name} ({detail}, {area} km²)",
  "aw.confirm.back": "Zurück zur Karte",
  "aw.confirm.save": "Speichern und {mb} MB herunterladen",
  "aw.confirm.toGeofabrik":
    "Ein Polygon ist jetzt größer als {max} km², daher kommen die Kartendaten von Geofabrik statt von Overpass: ein Download jedes Landes, das die Polygone berühren, auf sie zugeschnitten.",
  "aw.select": "Gebiet wählen",
  "aw.selectHint":
    "Zeichnen Sie die Grenzen des Projekts auf einer Karte. Kartendaten werden nur innerhalb davon heruntergeladen.",
  "aw.change": "Gebiet ändern",
  "aw.download": "etwa {mb} MB Kartendaten",
  "aw.downloadNow": "Kartendaten jetzt herunterladen",
  "aw.downloadNowHelp":
    "Die Werkzeuge lesen Straßen, Bahnstrecken und Gebäude dann aus der eigenen Kopie des Projekts.",
  "aw.liveOnlyHelp":
    "Die Werkzeuge lesen OpenStreetMap stattdessen live: langsamer, und es kann fehlschlagen, wenn der Dienst ausgelastet ist. Sie können die Daten später unter Kartendaten herunterladen.",
  "aw.liveOnly": "Kartendaten live gelesen",
  "aw.outline": "Umriss des Projektgebiets",
  "aw.prefsIntro":
    "Die um das Projekt gezeichneten Polygone. Kartendaten werden nur innerhalb davon heruntergeladen, im Detailgrad des jeweiligen Polygons.",
  "aw.dataFrom": "Kartendaten vom {date}",
  "aw.noData": "Kartendaten noch nicht heruntergeladen",
  "aw.editArea": "Gebiet bearbeiten",
  "aw.drawArea": "Gebiet zeichnen",
  "aw.refresh": "Kartendaten aktualisieren",
  "aw.refreshHelp":
    "Aktualisieren lädt die aktuellen OpenStreetMap-Daten für dasselbe Gebiet herunter; bis dahin behält die Planung ihren Datenstand.",
  "aw.none": "Noch kein Projektgebiet. Zeichnen Sie eines, damit die Werkzeuge Kartendaten haben.",
  "aw.saved": "Gebiet gespeichert.",
  "aw.data.noArea":
    "Zeichnen Sie zuerst das Projektgebiet in den Projekteinstellungen: Die Importe decken es ab.",
  "aw.data.area": "Projektgebiet: {names}. Die Importe decken nur diese Polygone ab, {area} km².",
  "aw.pop.none": "Noch kein Projektgebiet. Zeichnen Sie es in den Projekteinstellungen.",
  "aw.pop.box": "Die Polygone des Projektgebiets: {km2} km². Die Importe decken nur sie ab.",
  "aw.pop.view": "Noch kein Projektgebiet: Der Import deckt die Karte ab, die Sie sehen.",
  "aw.tiles.one": "{count} Kartenkachel",
  "aw.tiles.other": "{count} Kartenkacheln",
  "aw.count.one": "{count} Polygon",
  "aw.count.other": "{count} Polygone",
  "aw.out.title": "Kartendaten außerhalb des Projektgebiets herunterladen?",
  "aw.out.note":
    "Das Gebiet {name} reicht über das Projektgebiet hinaus. Für den äußeren Teil werden neue Kartendaten gebraucht.",
  "aw.out.part": "Äußerer Teil",
  "aw.out.km2": "etwa {km2} km²",
  "aw.out.detail": "Detailgrad für den äußeren Teil",
  "aw.out.overLimit":
    "Damit enthält das Projektgebiet mehr Kartendaten als die {mb} MB, die ein Projekt haben darf. Wählen Sie „Nur Hauptstraßen und Bahnstrecken“ oder verkleinern Sie das Gebiet in den Projekteinstellungen.",
  "aw.out.adds":
    "Herunterladen fügt das Gebiet als neues Polygon zum Projektgebiet hinzu; Sie können es später im Gebietsfenster bearbeiten.",
  "aw.out.keep": "Gebiet behalten, nicht herunterladen",
  "aw.out.download": "{mb} MB herunterladen",
  "aw.out.downloading": "Wird heruntergeladen…",
  "aw.data.regions": "Geofabrik-Regionen",
  "aw.data.regionsHelp":
    "Ein Download je Land, das die Polygone berühren, jeweils auf die Polygone zugeschnitten.",
  "aw.outside.streetLine":
    "Die Straßenlinie {name} reicht über das Projektgebiet hinaus, wo es keine Kartendaten gibt.",
  "aw.outside.pluginLine":
    "Die Linie {name} reicht über das Projektgebiet hinaus, wo es keine Kartendaten gibt.",
  "aw.outside.railway": "Die Bahnstrecke reicht über das Projektgebiet hinaus, wo es keine Kartendaten gibt.",
  "aw.outside.depot":
    "Der Betriebshof {name} reicht über das Projektgebiet hinaus, wo es keine Kartendaten gibt.",
  "aw.outside.cargoBike":
    "Die Lastenradroute reicht über das Projektgebiet hinaus, wo es keine Kartendaten gibt.",
  "aw.outside.fix": "Erweitern Sie das Gebiet in den Projekteinstellungen unter Projektgebiet.",
  "aw.mode": "Gebiet aus",
  "aw.mode.auto": "Meiner Zeichnung folgen",
  "aw.mode.autoHelp":
    "Das Gebiet wird um Ihre Stationen, Haltestellen, Betriebshöfe und Linien gelegt und folgt ihnen beim Zeichnen.",
  "aw.mode.drawNow": "Gebiet jetzt zeichnen",
  "aw.mode.drawNowHelp": "Zeichnen Sie vor dem Start die Ränder des Projekts auf einer Karte.",
  "aw.mode.keep": "Gebiet behalten",
  "aw.mode.keepHelp": "Die Kopie umfasst dasselbe Gebiet wie das Projekt, aus dem sie stammt.",
  "aw.mode.drawn": "Gezeichnetes Gebiet",
  "aw.mode.drawnHelp": "Die Polygone, die Sie im Gebietsfenster zeichnen.",
  "aw.dist.station": "Um Stationen (m)",
  "aw.dist.line": "Entlang Linien (m)",
  "aw.dist.help":
    "Haltestellen und Betriebshöfe zählen als Stationen. Mit heruntergeladenen Kartendaten umfasst das Gebiet auch 2 km um sie.",
  "aw.dist.apply": "Abstände übernehmen",
  "aw.auto.none":
    "Noch nichts gezeichnet. Das Gebiet erscheint um die erste Station, Haltestelle, den ersten Betriebshof oder die erste Linie, die Sie zeichnen.",
  "aw.auto.drawHint": "Wenn Sie das Gebiet selbst zeichnen, folgt es nicht mehr der Zeichnung.",
  "aw.updating": "Projektgebiet wird aktualisiert",
  "aw.updatingStep": "Folgt der Zeichnung",
} satisfies AreaMessages;
