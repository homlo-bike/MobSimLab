import type { scenariosUiEn } from "./en";

/** it messages of project scenarios; see ./en.ts. */
export const scenariosUiIt: Record<keyof typeof scenariosUiEn, string> = {
  "scn2.default": "Predefinito",
  "scn2.title": "Scenari",
  "scn2.intro":
    "Ogni scenario è una fase del progetto. Ogni oggetto appartiene a uno o più scenari, spuntati nelle sue impostazioni, così nulla viene disegnato due volte. La mappa, gli strumenti e le tabelle mostrano lo scenario scelto in Livelli della mappa, e i nuovi oggetti vanno in esso.",
  "scn2.nameOf": "Nome di {name}",
  "scn2.up": "Sposta su {name}",
  "scn2.down": "Sposta giù {name}",
  "scn2.archive": "Archivia",
  "scn2.unarchive": "Ripristina",
  "scn2.archived": "archiviato",
  "scn2.deleteConfirm": "Eliminare {name}? Vengono eliminati anche gli oggetti che appartengono solo a esso.",
  "scn2.deleteYes": "Elimina",
  "scn2.lastOne": "Un progetto mantiene almeno uno scenario.",
  "scn2.new": "Nuovo scenario",
  "scn2.copyFrom": "Inizia con gli oggetti di",
  "scn2.copyNone": "Nessun oggetto",
  "scn2.add": "Aggiungi scenario",
  "scn2.field": "Scenari",
  "scn2.mapLabel": "Scenario",
  "scn2.compareIntro":
    "I valori di ogni scenario, calcolati dagli oggetti che gli appartengono. Crea e gestisci gli scenari in Preferenze del progetto → Scenari.",
  "scn2.shownTag": "sulla mappa",
  "scn2.vsShown": "{change} rispetto a {name}",
};
