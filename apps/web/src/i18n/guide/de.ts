import type { Guide } from "./types";

/** The guide to the whole app in German (see `en.ts`). */
export const guideDe: Guide = [
  {
    id: "start",
    title: "Erste Schritte",
    body: [
      "Mit MobSimLab planen Sie den öffentlichen Verkehr auf einer echten Karte: Sie zeichnen Bus-, Straßenbahn-, U-Bahn- und Bahnlinien, prüfen, ob sie pünktlich fahren, und schätzen, was sie kosten und was sie bringen.",
      "Die **Projektübersicht** listet die Projekte, die Sie öffnen können. **Neues Projekt** fragt nach einem Namen, dem Gebiet, dem Ausgangspunkt (ein leeres Netz oder die Kopie eines anderen Projekts) und den Verkehrsmitteln, die Sie einsetzen wollen; danach öffnet sich das Projekt auf **Erstellen**. Öffnen Sie das Menü eines Projekts (die Schaltfläche ⋯, ein Rechtsklick oder auf dem Handy langes Drücken), um es umzubenennen, zu teilen, den Zugriff zu verwalten, zu duplizieren, zu archivieren oder zu löschen, oder um es mit **Als .mslab-Datei speichern** zu sichern: Die Datei enthält das ganze Projekt, sodass Sie eine Kopie aufbewahren oder in ein anderes MobSimLab übertragen können.",
      "Eigentümer und Bearbeiter ändern ein Projekt; Kommentatoren fügen Kommentare hinzu; Betrachter sehen nur zu. Ihre Rolle in jedem Projekt steht auf dessen Karte.",
    ],
  },
  {
    id: "top-bar",
    title: "Die obere Leiste",
    body: [
      "**MSL** führt Sie zurück zur Projektübersicht (auf dem Handy tut das der Zurück-Pfeil). Daneben steht der Projektname: Wenn Sie das Projekt ändern dürfen, klicken Sie auf den Namen, um ihn zu ändern, und bestätigen mit der Eingabetaste oder einem Klick daneben; mit Escape bleibt er, wie er war.",
      "Das Symbol hinter dem Namen zeigt, ob Ihre Arbeit gespeichert ist. Alles wird kurz nach jeder Änderung gespeichert; es gibt keine Schaltfläche zum Speichern. Ein **grüner Haken** bedeutet gespeichert, **graue Pfeile** bedeuten, dass gespeichert wird, eine **gelbe Warnung** bedeutet, dass die Verbindung abgebrochen ist und Ihre Änderungen auf diesem Gerät bleiben, während MobSimLab es weiter versucht, und ein **roter Fehler** bedeutet, dass der Server die Änderung abgelehnt hat: Klicken Sie darauf, um es erneut zu versuchen. Zeigen Sie auf das Symbol, um die Einzelheiten zu lesen.",
      "Danach folgen die Tabs: **Simulator**, **Erstellen**, **Schema**, **GIS**, **Tabellen** und **Einstellungen**, dazu ein Tab für jedes Plugin, das das Projekt nutzt. Auf dem Handy liegen sie am unteren Bildschirmrand.",
      "Rechts sind **Rückgängig** und **Wiederholen** (auch ⌘Z oder Strg+Z sowie ⌘⇧Z oder Strg+Y), die **Glocke** mit den Prüfungen aller Verkehrsmittel und Ihr Bild, das Ihr Menü öffnet.",
    ],
  },
  {
    id: "menu",
    title: "Ihr Menü",
    body: [
      "Klicken Sie oben rechts auf Ihr Bild. Ihr Bild stammt aus der Anmeldung Ihrer Organisation (zum Beispiel Authentik); wenn Sie es dort ändern, zeigt MobSimLab das neue innerhalb einer Stunde oder bei Ihrer nächsten Anmeldung. Ohne Bild sehen Sie Ihre Initialen.",
      "**Benutzereinstellungen** zeigt Ihren Namen, Ihre E-Mail-Adresse und Ihre Rolle aus der Anmeldung sowie Ihre Sprache. Der Tab **App-Einstellungen** enthält das Farbschema (hell, dunkel oder das des Geräts), größere Bedienflächen, reduzierte Bewegung und vorhandene Bahnstrecken auf der Karte. Die Einstellungen werden in Ihrem Konto gespeichert und folgen Ihnen auf andere Geräte.",
      "**Verbundene Agenten** listet die KI-Apps auf, die Sie verbunden haben. Eigentümer und Admins sehen außerdem **Verwaltungseinstellungen**: Benutzer, Anmelderegeln und das Prüfprotokoll.",
      "**Anleitung** öffnet diesen Text, **Rundgang starten** (in einem Projekt) zeigt der Reihe nach auf jeden Teil des Bildschirms, und **Über MobSimLab** nennt die Version, die Lizenz und Links zum Quellcode und zur Dokumentation.",
    ],
  },
  {
    id: "map",
    title: "Die Karte",
    body: [
      "Ziehen verschiebt die Karte, Scrollen oder Zusammenziehen zoomt, und Ziehen mit der rechten Maustaste oder mit zwei Fingern dreht und neigt sie. Das **Suchfeld** findet eine Stadt, Straße, Station oder Adresse.",
      "Die Schaltfläche **Ebenen** listet jede Ebene auf, die die Karte zeigen kann: Gleise, Stationen, Linien, Haltestellen, Depots, Straßenaufteilungen und Gebiete des Projekts, die Ebenen des geöffneten Werkzeugs, Hilfsebenen (Gebäude in der Nähe des Netzes, von Linien genutzte Straßen) und Bilder. Die oberste Ebene wird zuoberst gezeichnet: Ziehen Sie eine Ebene am Griff, um die Reihenfolge zu ändern, schalten Sie sie ein oder aus und öffnen Sie ihre Einstellungen für die Deckkraft (und bei Bildern einen Mischmodus wie Multiplizieren für die Geländeschummerung). Darunter funktioniert die Gruppe der Grundkarten genauso, immer unter den Ebenen: die OpenFreeMap-Karte (ihr Stil wird in den Einstellungen gewählt), ihre Orts- und Straßennamen sowie jedes Luft- oder Satellitenbild. Schalten Sie so viele ein, wie Sie brauchen, und sortieren Sie sie, zum Beispiel Luftbilder über der Karte mit den Namen darüber.",
    ],
  },
  {
    id: "street-lines",
    title: "Erstellen: Straßenlinien",
    body: [
      "Wählen Sie in **Erstellen** die **Straßenlinie**, um Bus-, BRT-, Oberleitungsbus- und Fernbuslinien auf den Straßen zu zeichnen. Zoomen Sie auf Straßenebene; die Straßen laden sich beim Verschieben der Karte von selbst.",
      "Wählen Sie das Verkehrsmittel und geben Sie der Linie einen Namen, dann klicken Sie in die Karte, um Haltestellen zu setzen: Die Route folgt von Haltestelle zu Haltestelle den Straßen, die das Fahrzeug benutzen darf. Ziehen Sie eine Haltestelle, um sie zu verschieben. Das Feld zeigt Länge, Fahrzeit, Takt, Fahrplan und Betriebshof der Linie und listet alle Probleme auf.",
      "**Betriebshöfe** gehören zum Werkzeug Straßenlinie: Setzen Sie einen Betriebshof und legen Sie Abstellflächen und Gebäude an; die Linien beginnen und beenden ihren Tag dort.",
    ],
  },
  {
    id: "railways",
    title: "Erstellen: Bahnstrecken",
    body: [
      "Wählen Sie **Schienenlinie**, um Straßenbahn-, Stadtbahn-, U-Bahn-, S-Bahn-, Regional-, Fernverkehrs- und Hochgeschwindigkeitsstrecken maßstabsgetreu zu entwerfen: Stationen, Gleise, Weichen und Kreuzungen.",
      "Wählen Sie zuerst das Verkehrsmittel: Spurweite, Gleisabstand, Kurvenradien, Neigungen, Geschwindigkeiten und Bahnsteige ergeben sich daraus. Zeichnen Sie Stationen, dann Gleise dazwischen, und setzen Sie Weichen, wo sich Linien treffen. Der Editor prüft die Zeichnung beim Arbeiten an den Entwurfsregeln des Verkehrsmittels und zeigt Höhen und Neigungen entlang des Gleises.",
      "Die Linien verkehren über die Gleise: Geben Sie jeder ihre Halte, ihren Zug und ihren Takt, dann **Fahrplan veröffentlichen**. Veröffentlichte Linien sind das, was der Simulator, das Schema und die Tabellen lesen.",
      "Weitere Werkzeuge der Plugins des Projekts, etwa für Seilbahnen, Fähren oder Lastenräder, erscheinen neben Straßenlinie und Schienenlinie.",
    ],
  },
  {
    id: "simulator",
    title: "Simulator",
    body: [
      "**System testen** lässt die Linien des Projekts für einen gewählten Zeitraum laufen (Morgenspitze, Mittag, Abendspitze, Abend oder andere Zeiten) und sagt Ihnen, ob die Bahnlinien auf die Gleise passen, ob Züge und Busse pünktlich fahren, ob kleine Verspätungen abklingen, wie viele Züge jede Linie tragen könnte und ob alle Platz finden. Sehen Sie sich die Wiedergabe auf der Karte an.",
      "**Reisezeit A → B** plant Reisen von Haustür zu Haustür über Ihr Netz: Klicken Sie auf A, dann auf B, und wählen Sie **Abfahrt um** oder **Ankunft bis**.",
      "Die **Straßensimulation** lässt Ihre Straßenlinien im Verkehr laufen, mit Autos und Ampeln, von ihren Betriebshöfen aus und zurück, auf dem Server. **Jahre** simuliert einen typischen Tag jedes Tagestyps und addiert sie über die gewählten Jahre oder Daten.",
      "Läufe werden mit dem Projekt gespeichert, damit andere sie öffnen können.",
    ],
  },
  {
    id: "schematic",
    title: "Schema",
    body: [
      "Der Tab **Schema** zeichnet alle Linien des Projekts als Liniennetzplan, mit geraden und 45°-Abschnitten und gemeinsamen Stationen als Umsteigepunkten, und jede Linie für sich als Streckenband. Haltestellen verschiedener Linien mit demselben Namen nah beieinander sind eine Station. Exportieren Sie die Pläne als Bilder und zeichnen Sie Tarifzonen in den Netzplan, um Zonentarife abzubilden.",
    ],
  },
  {
    id: "gis",
    title: "GIS",
    body: [
      "**Straßen**: Tippen Sie auf eine Straße, um sie selbst abschnittsweise aufzuteilen (Busspuren, Straßenbahngleise, für Autos gesperrt), wo OpenStreetMap falsch ist oder um eine Änderung zu testen. Ihre Aufteilung nutzen die Linienwerkzeuge und die Straßensimulation. Dieselbe Ansicht misst die **Fußwegabdeckung** rund um die Haltestellen, die **Haltestellenabstände** entlang jeder Linie und die **Lärmkarte**.",
      "**Gebiete**: Zeichnen oder importieren Sie Flächen und tragen Sie ein, was Sie über sie wissen (Bevölkerung, Arbeitsplätze, Bodenwert); das hat Vorrang vor offenen Daten. **Nachfragezonen** sind die Zonen des Nachfragemodells.",
      "**Bevölkerung** importiert WorldPop oder GHSL oder Ihre eigenen Dateien und wählt die Ebene, die das Projekt nutzt. **Kartendaten** bewahrt eine Kopie von OpenStreetMap und der Geländehöhen mit dem Projekt auf, sodass die Werkzeuge schneller sind und alle dieselben Daten sehen.",
    ],
  },
  {
    id: "tables",
    title: "Tabellen",
    body: [
      "Der Tab **Tabellen** beginnt mit der Zusammenfassung des Netzes, den Mengen der Infrastruktur sowie Betrieb und Fahrzeugflotte. Danach kommen die **Kostentabellen** (Bau- und jährliche Betriebskosten, niedrig, mittel und hoch), die **Nutzentabellen** (Fahrgäste, BIP, Bodenwert, Steuereinnahmen und Zugang zu Arbeit und Diensten), das **Nachfragemodell**, die **Fahrgeldeinnahmen** und die **Bewertung**, die Kosten und Nutzen Jahr für Jahr abwägt, mit Sensitivitätstests und einer Mehrkriterienanalyse.",
      "Die Zahlen sind fundierte Schätzungen, die das Projekt einordnen sollen, kein Budget und keine Prognose. Jeder Wert dahinter kann für das Projekt geändert werden, mit seiner Quelle daneben.",
    ],
  },
  {
    id: "preferences",
    title: "Einstellungen",
    body: [
      "Der Tab **Einstellungen** enthält, was für das ganze Projekt gilt: seine Beschreibung und sein Gebiet, die Währung, die Fahrzeit im Verkehr, die Entwurfsregeln je Verkehrsmittel, die Fahrzeuge (die Katalogfahrzeuge, die das Projekt nutzt, Ihre eigenen Fahrzeuge und die Flotte), den Kalender und die Jahre, die Werte des Nachfragemodells und die Plugins, die das Projekt nutzt. Änderungen dort gelten überall, wo der Wert verwendet wird; **Wert der Bibliothek verwenden** setzt einen Wert zurück.",
    ],
  },
  {
    id: "checks",
    title: "Prüfungen und Kommentare",
    body: [
      "Die **Glocke** listet die Prüfungen aller Verkehrsmittel, Fehler zuerst, mit den Linien, Bahnstrecken und Betriebshöfen, um die es geht. Wählen Sie eine aus, um dorthin zu springen.",
      "Kommentatoren, Bearbeiter und Eigentümer können Kommentare auf der Karte und an Zeichnungen hinterlassen; die Glocke meldet auch neue Kommentare in Ihren Projekten.",
    ],
  },
  {
    id: "agents",
    title: "KI-Agenten",
    body: [
      "Verbinden Sie Claude oder eine andere App, die das Model Context Protocol (MCP) spricht, über **Verbundene Agenten** in Ihrem Menü und bitten Sie sie, Haltestellen- und Liniensszenarien zu bauen, sie an der Fußwegregel zu prüfen, zu verbessern und zu vergleichen. Der Agent nutzt Ihr eigenes KI-Konto; MobSimLab betreibt und bezahlt nie ein KI-Modell. Sie können sehen, was ein Agent getan hat, und ihn jederzeit trennen.",
    ],
  },
  {
    id: "more",
    title: "Weitere Hilfe",
    body: [
      "Die vollständige Dokumentation mit jedem Wert und jeder Methode ist unter **Über MobSimLab** in Ihrem Menü verlinkt. Wenn etwas nicht wie beschrieben funktioniert, finden Sie dort auch **Problem melden**.",
    ],
  },
];
