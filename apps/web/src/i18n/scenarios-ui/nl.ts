import type { scenariosUiEn } from "./en";

/** nl messages of project scenarios; see ./en.ts. */
export const scenariosUiNl: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Standaard",
  "scn2.title": "Scenario's",
  "scn2.intro":
    "Elk scenario is een fase van het project. Elk object hoort bij één of meer scenario's, aangevinkt in zijn instellingen, zodat niets twee keer getekend wordt. De kaart, de hulpmiddelen en de tabellen tonen het scenario dat onder Kaartlagen gekozen is, en nieuwe objecten komen daarin.",
  "scn2.nameOf": "Naam van {name}",
  "scn2.up": "{name} omhoog",
  "scn2.down": "{name} omlaag",
  "scn2.archive": "Archiveren",
  "scn2.unarchive": "Herstellen",
  "scn2.archived": "gearchiveerd",
  "scn2.deleteConfirm": "{name} verwijderen? Objecten die alleen daarbij horen, worden ook verwijderd.",
  "scn2.deleteYes": "Verwijderen",
  "scn2.lastOne": "Een project houdt minstens één scenario.",
  "scn2.new": "Nieuw scenario",
  "scn2.copyFrom": "Beginnen met de objecten van",
  "scn2.copyNone": "Geen objecten",
  "scn2.add": "Scenario toevoegen",
  "scn2.field": "Scenario's",
  "scn2.mapLabel": "Scenario",
  "scn2.compareIntro":
    "De cijfers van elk scenario, berekend uit de objecten die erbij horen. Maak en beheer scenario's in Projectvoorkeuren → Scenario's.",
  "scn2.shownTag": "op de kaart",
  "scn2.vsShown": "{change} t.o.v. {name}",
};
