import type { FitMessages } from "./en";

/** Fit report messages (nl). */
export const fitNl = {
  "tnav.demand.fit": "Modelfit",
  "fit.title": "Modelfit",
  "fit.intro":
    "Vergelijkt de instappers op een werkdag van de volledige simulatie met wat is waargenomen. Een GEH onder 5 is een goede overeenkomst; werkdagcijfers worden daarvoor over {hours} uur verdeeld, omdat GEH voor uurstromen is bedoeld.",
  "fit.noRun": "Voer in Sim Lab een volledige simulatie met Reizigers uit om te vergelijken.",
  "fit.nothing":
    "Nog niets waargenomen. Upload waargenomen tellingen of vul hieronder instappers per halte in.",
  "fit.counts": "Waargenomen tellingen",
  "fit.stations": "Ingevulde instappers",
  "fit.col.set": "Waarnemingen",
  "fit.col.compared": "Vergeleken",
  "fit.col.geh": "GEH onder 5",
  "fit.col.rmse": "%RMSE",
  "fit.col.r2": "R²",
  "fit.matched": "{matched} van {total}",
  "fit.col.item": "Lijn of halte",
  "fit.col.observed": "Waargenomen",
  "fit.col.modelled": "Gemodelleerd",
  "fit.col.gehValue": "GEH",
  "fit.kind.line": "Lijn",
  "fit.kind.stop": "Halte",
  "fit.notInRun": "Niet in run",
  "fit.rows": "Elke telling ({n})",
  "fit.rowsTyped": "Elke halte ({n})",
  "fit.shares": "Vervoerwijzeverdeling",
  "fit.col.mode": "Vervoerwijze",
  "fit.mode.transit": "Openbaar vervoer",
  "fit.mode.car": "Auto",
  "fit.mode.walk": "Lopen",
  "fit.mode.cycle": "Fietsen",
  "fit.carKm": "Gemiddelde autorit",
  "fit.upload": "Tellingen uploaden (CSV)",
  "fit.uploadHelp":
    "Kolommen kind (line of stop), id (een id of naam) en instappers op een werkdag. Vervangt de eerder opgeslagen tellingen, en runs in Sim Lab kalibreren erop.",
  "fit.remove": "Tellingen verwijderen",
} satisfies FitMessages;
