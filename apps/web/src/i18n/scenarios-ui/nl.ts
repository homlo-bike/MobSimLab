import type { scenariosUiEn } from "./en";

/** nl messages of project scenarios; see ./en.ts. */
export const scenariosUiNl: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Standaard",
  "scn2.title": "Scenario's",
  "scn2.intro":
    "Elk object hoort bij één of meer scenario's. De kaart toont het scenario gekozen bij Kaartlagen.",
  "scn2.nameOf": "Naam van {name}",
  "scn2.up": "Omhoog",
  "scn2.down": "Omlaag",
  "scn2.archive": "Archiveren",
  "scn2.unarchive": "Herstellen",
  "scn2.archived": "Gearchiveerd",
  "scn2.deleteConfirm": "{name} verwijderen? Objecten die alleen daarin zitten, worden ook verwijderd.",
  "scn2.deleteYes": "Verwijderen",
  "scn2.lastOne": "Laatste scenario",
  "scn2.new": "Nieuw scenario",
  "scn2.copyFrom": "Objecten kopiëren uit",
  "scn2.copyNone": "Geen",
  "scn2.add": "Scenario toevoegen",
  "scn2.field": "Scenario's",
  "scn2.mapLabel": "Scenario",
  "scn2.compareIntro": "Cijfers per scenario. Beheer scenario's in de projectvoorkeuren.",
  "scn2.shownTag": "Op kaart",
  "scn2.vsShown": "{change} t.o.v. {name}",
  "scn2.runOf": "Run van {when}",
  "scn2.runOlder": "Run van {when} (niet de nieuwste)",
  "scn2.noRun": "Nog geen run",
  "scn2.runStale": "Verouderd",
  "scn2.run": "Uitvoeren",
  "scn2.runName": "{name} uitvoeren",
  "scn2.runNote": "Uitvoeren opent Sim Lab met dat scenario op de kaart.",
};
