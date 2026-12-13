import type { layoutEn } from "./en";

/** nl messages of the reworked project layout; see ./en.ts. */
export const layoutNl: Record<keyof typeof layoutEn, string> = {
  "layout.story": "Verhaalmodus",
  "layout.storyExit": "Verhaalmodus verlaten",
  "layout.street.create": "Lijn maken",
  "layout.street.close": "Lijn sluiten",
  "layout.rail.split": "Spoor splitsen",
  "layout.rail.join": "Sporen samenvoegen",
  "layout.rail.selectFirst": "Select a track first",
  "layout.rail.hint.split": "Klik op het geselecteerde spoor waar het in tweeën moet.",
  "layout.rail.joined": "De sporen zijn samengevoegd tot spoor {a}.",
  "layout.rail.changeoverOnEnd":
    "Een systeemovergang ligt op een spooreinde: klik op het einde van een spoor.",
  "layout.setup.latchHint":
    "Klik op straten of kruispunten om ze te selecteren; klik er nog eens op om ze eruit te halen.",
  "layout.reg.searchButton": "Zoeken",
  "layout.reg.searching": "Zoeken naar ‘{query}’…",
  "layout.acc.osmTitle": "Plaatsen uit OpenStreetMap",
  "layout.acc.osmHint": "Kies welke soorten plaatsen als kansen tellen.",
  "layout.acc.pointsTitle": "Uw punten op de kaart",
  "layout.acc.pointsHint":
    "Voeg plaatsen toe die de kaartgegevens niet hebben, zoals een kliniek, een school of een grote werkgever, met wat ze zijn.",
  "layout.acc.addPoint": "Bestemmingspunt toevoegen",
  "layout.acc.placing": "Klik op de kaart waar de plaats ligt (Esc om te stoppen)",
  "layout.acc.newPoint": "Nieuw bestemmingspunt",
  "layout.acc.category": "Wat het is",
  "layout.acc.description": "Beschrijving",
  "layout.acc.savePoint": "Punt toevoegen",
  "layout.acc.removePoint": "{name} verwijderen",
  "layout.acc.cat.health": "Gezondheid",
  "layout.acc.cat.education": "Onderwijs",
  "layout.acc.cat.work": "Werk",
  "layout.acc.cat.shopping": "Winkelen",
  "layout.acc.cat.leisure": "Vrije tijd",
  "layout.acc.cat.other": "Overig",
};
