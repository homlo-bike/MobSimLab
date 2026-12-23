import type { SaveStatusMessages } from "./en";

/** Save symbol messages (pl). */
export const saveStatusPl = {
  "save.savedAt": "Zapisano o {time}",
  "save.notSaved": "Nie zapisano",
  "save.notSavedYet": "Jeszcze nie zapisano",
  "save.noConnection": "Brak połączenia",
  "save.noServer": "Brak połączenia z serwerem.",
  "save.deviceOfflineShort": "Urządzenie offline",
  "save.deviceOffline": "To urządzenie jest offline.",
  "save.reconnecting": "Ponowne łączenie…",
  "save.connected": "Połączono",
  "save.conflictShort": "Konflikt zapisu",
  "save.kept.one": "{count} rysunek pozostaje na tym urządzeniu do czasu zapisania.",
  "save.kept.other": "Rysunki ({count}) pozostają na tym urządzeniu do czasu zapisania.",
  "save.notKept.one":
    "{count} rysunek nie jest przechowywany na tym urządzeniu: nie zamykaj strony do czasu zapisania.",
  "save.notKept.other":
    "Rysunki ({count}) nie są przechowywane na tym urządzeniu: nie zamykaj strony do czasu zapisania.",
  "save.discarded": "Odrzucone zmiany (Weź tamtą)",
  "save.bringBack": "Przywróć: {drawing} ({time})",
  "save.details": "Zapis i połączenie",
  "save.connection": "Połączenie",
  "save.changes": "Zmiany",
} satisfies SaveStatusMessages;
