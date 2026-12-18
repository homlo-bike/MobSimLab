import type { VersionHistoryMessages } from "./en";

/** Version history messages (nl). */
export const versionHistoryNl = {
  "history.title": "Versiegeschiedenis",
  "history.kept":
    "Elke opslag wordt bewaard: alles van de laatste 24 uur, daarna één per uur gedurende een week, daarna één per dag gedurende 90 dagen.",
  "history.part": "Onderdeel",
  "history.version": "Versie {n}",
  "history.current": "Huidig",
  "history.agent": "{name} (agent)",
  "history.stations": "Stations: {n}",
  "history.tracks": "Sporen: {n}",
  "history.km": "Spoor-km: {n}",
  "history.lines": "Lijnen: {n}",
  "history.restoredFrom": "Hersteld van versie {n}",
  "history.preview": "Bekijken op de kaart",
  "history.restore": "Herstellen",
  "history.restored": "Versie {n} is hersteld als versie {m}.",
  "history.clash": "Iemand heeft dit onderdeel net opgeslagen. Probeer het opnieuw.",
  "history.unsaved": "Uw laatste wijzigingen worden nog opgeslagen. Probeer het zo opnieuw.",
  "history.empty": "Er zijn nog geen versies bewaard.",
  "history.more": "Oudere versies tonen",
  "history.previewing": "Versie {n} van {when} staat in paars op de kaart. Het project verandert niet.",
  "history.back": "Terug naar geschiedenis",
  "history.closePreview": "Voorbeeld sluiten",
  "history.bigRemoval":
    "Deze wijziging verwijdert {removed} van de {total} stations, sporen en wissels van het spoor. Ze wordt pas opgeslagen als u kiest.",
  "history.saveAnyway": "Toch opslaan",
  "history.deleteOlder": "Oudere versies verwijderen",
  "history.deleteOlderAsk":
    "Alle versies behalve de huidige verwijderen? Dit kan niet ongedaan worden gemaakt.",
  "history.deletedOlder": "{n} oudere versies zijn verwijderd.",
} satisfies VersionHistoryMessages;
