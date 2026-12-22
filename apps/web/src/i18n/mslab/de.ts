import type { MslabMessages } from "./en";

/** .mslab project file messages (de). */
export const mslabDe = {
  "menu.saveMslab": "Als .mslab-Datei speichern",
  "home.openMslab": ".mslab-Datei öffnen",
  "home.openingMslab": "Datei wird geöffnet…",
  "home.openedMslab": "„{name}“ als neues Projekt geöffnet.",
  "home.leftOut": "Nicht übernommen: {list}",
  "mslab.body":
    "Speichert Zeichnungen, Einstellungen, Szenarien und Plugins des Projekts in einer Datei, die sich in jedem MobSimLab wieder öffnen lässt.",
  "mslab.runs": "Gespeicherte Simulationsläufe einschließen (Datei wird größer)",
  "mslab.map":
    "Kartendaten für den statischen Viewer einschließen: Straßen, Gebäude, Bevölkerung und Länderdaten des Projektgebiets (größere Datei; kann einige Minuten dauern)",
  "static.empty":
    "Diese Website enthält noch keine Projekte. Legen Sie .mslab-Dateien in ihren Ordner projects und führen Sie tools/add-projects.mjs aus.",
  "mslab.save": "Datei speichern",
  "mslab.saving": "Datei wird gespeichert…",
  "mslab.saveFailed": "Die Datei konnte nicht gespeichert werden: {reason}",
  "savedFiles.title": "Gespeicherte Projektdateien",
  "savedFiles.intro":
    "Wählen Sie, was eine gespeicherte .mslab-Datei enthält. Ein aus der Datei geöffnetes Projekt nutzt diese Daten sofort. Die Größen gelten vor der Komprimierung.",
  "savedFiles.refresh": "Aktualisieren",
  "savedFiles.loadFailed": "Die Größen konnten nicht geladen werden.",
  "savedFiles.whenSaving": "Wird beim Speichern der Datei erstellt",
  "savedFiles.none": "Noch keine",
  "savedFiles.from": "Von {source}",
  "savedFiles.at": "Zuletzt aktualisiert {date}",
  "savedFiles.update": "Aktualisieren",
  "savedFiles.updateOf": "{name} aktualisieren",
  "savedFiles.always": "Immer gespeichert",
  "savedFiles.later": "Noch nicht in Dateien gespeichert: kommt in einem späteren Update",
  "savedFiles.include": "{name} in gespeicherte Dateien aufnehmen",
  "savedFiles.total": "Jetzt in Dateien gespeichert: {size} vor der Komprimierung",
  "savedFiles.design": "Zeichnungen und Einstellungen",
  "savedFiles.vehicles": "Eigene Fahrzeuge und Flotte",
  "savedFiles.processed": "Berechnete Ergebnisse (Fahrpläne, Tabellen, GIS, Netzplan)",
  "savedFiles.runs": "Simulations- und Nachfrageläufe (mit OD-Matrizen)",
  "savedFiles.comments": "Kommentare und Diskussionen",
  "savedFiles.history": "Änderungsverlauf",
  "savedFiles.osm": "OpenStreetMap-Daten des Projektgebiets",
  "savedFiles.liveTiles": "Kartenkacheln, die die Werkzeuge live abgerufen haben",
  "savedFiles.elevation": "Höhendaten",
  "savedFiles.population": "Bevölkerung",
  "savedFiles.uploads": "Ihre hochgeladenen Karten-, Höhen- und Bevölkerungsdateien",
  "savedFiles.facts": "Standortdaten (Land, Feiertage, Klima)",
  "savedFiles.economy": "Wirtschaftsdaten (Weltbank)",
  "savedFiles.otherFetched": "Weitere abgerufene Daten (Leihräder, Wassertiefen, Orte)",
  "savedFiles.viewerMap": "Kartendaten für den statischen Viewer",
  "mslab.results":
    "Von den Werkzeugen berechnete Ergebnisse einschließen (das Projekt öffnet sich, ohne sie neu zu berechnen)",
  "mslab.vehicles": "Eigene Fahrzeuge und Flotte des Projekts einschließen",
  "mslab.fromPrefs": "Diese Auswahl startet mit Projekteinstellungen → Gespeicherte Projektdateien.",
  "mslab.comments": "Kommentare und Diskussionen einschließen",
  "mslab.history": "Verlauf der geänderten Werte einschließen",
  "mslab.fetched":
    "Heruntergeladene Daten einschließen (Kartenkacheln, Höhen, Bevölkerung, Klima- und Wirtschaftszahlen), wie in den Projekteinstellungen gewählt",
  "mslab.fromFile": "aus der Projektdatei",
  "missingData.title": "Daten, die nicht in der Datei waren",
  "missingData.body":
    "„{name}“ wurde ohne die folgenden Daten geöffnet. Nichts wird heruntergeladen, bevor Sie es verlangen. „Herunterladen“ öffnet das Projekt an der Stelle, an der Sie den Download starten.",
  "missingData.download": "Herunterladen",
  "missingData.downloadOf": "{name} herunterladen",
  "missingData.later": "Nicht jetzt",
  "missingData.tooLarge":
    "Die Datei ist größer als die {max}, die dieses MobSimLab öffnet. Sie wurde ohne Folgendes geöffnet: {list}.",
} satisfies MslabMessages;
