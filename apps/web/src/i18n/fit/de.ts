import type { FitMessages } from "./en";

/** Fit report messages (de). */
export const fitDe = {
  "tnav.demand.fit": "Modellgüte",
  "fit.title": "Modellgüte",
  "fit.intro":
    "Vergleicht die werktäglichen Einstiege der vollständigen Simulation mit den beobachteten. Ein GEH unter 5 gilt als gute Übereinstimmung; dafür werden Werktagswerte auf {hours} Stunden verteilt, da GEH für Stundenwerte gedacht ist.",
  "fit.noRun":
    "Lassen Sie in Sim Lab eine vollständige Simulation mit Fahrgastzahlen laufen, um zu vergleichen.",
  "fit.nothing": "Noch nichts beobachtet. Tragen Sie unten Einstiege je Haltestelle ein.",
  "fit.counts": "Beobachtete Zählungen",
  "fit.stations": "Eingetragene Einstiege",
  "fit.col.set": "Beobachtungen",
  "fit.col.compared": "Verglichen",
  "fit.col.geh": "GEH unter 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} von {total}",
  "fit.col.item": "Linie oder Haltestelle",
  "fit.col.observed": "Beobachtet",
  "fit.col.modelled": "Modelliert",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Linie",
  "fit.kind.stop": "Haltestelle",
  "fit.notInRun": "Nicht im Lauf",
  "fit.rows": "Jede Zählung ({n})",
  "fit.rowsTyped": "Jede Haltestelle ({n})",
  "fit.shares": "Verkehrsmittelanteile",
  "fit.col.mode": "Verkehrsmittel",
  "fit.mode.transit": "Öffentlicher Verkehr",
  "fit.mode.car": "Auto",
  "fit.mode.walk": "Zu Fuß",
  "fit.mode.cycle": "Fahrrad",
  "fit.carKm": "Mittlere Autofahrt",
  "fit.typedHelp": "Die Läufe in Sim Lab kalibrieren auf die je Haltestelle eingetragenen Einstiege.",
  "fit.remove": "Zählungen entfernen",
  "fit.removeConfirm":
    "Alle {count} importierten Zählungen entfernen? Nur ein KI-Agent kann sie erneut importieren.",
} satisfies FitMessages;
