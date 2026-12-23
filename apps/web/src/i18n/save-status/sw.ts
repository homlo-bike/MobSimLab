import type { SaveStatusMessages } from "./en";

/** Save symbol messages (sw). */
export const saveStatusSw = {
  "save.savedAt": "Imehifadhiwa saa {time}",
  "save.notSaved": "Haijahifadhiwa",
  "save.notSavedYet": "Bado haijahifadhiwa",
  "save.noConnection": "Hakuna muunganisho",
  "save.noServer": "Hakuna muunganisho na seva.",
  "save.deviceOfflineShort": "Kifaa nje ya mtandao",
  "save.deviceOffline": "Kifaa hiki kiko nje ya mtandao.",
  "save.reconnecting": "Inaunganisha upya…",
  "save.connected": "Imeunganishwa",
  "save.conflictShort": "Mgongano wa kuhifadhi",
  "save.kept.one": "Mchoro {count} umewekwa kwenye kifaa hiki hadi uhifadhiwe.",
  "save.kept.other": "Michoro {count} imewekwa kwenye kifaa hiki hadi ihifadhiwe.",
  "save.notKept.one": "Mchoro {count} haukuwekwa kwenye kifaa hiki: acha ukurasa huu wazi hadi uhifadhiwe.",
  "save.notKept.other":
    "Michoro {count} haikuwekwa kwenye kifaa hiki: acha ukurasa huu wazi hadi ihifadhiwe.",
  "save.discarded": "Mabadiliko uliyoacha (Tumia yao)",
  "save.bringBack": "Rudisha: {drawing} ({time})",
  "save.details": "Kuhifadhi na muunganisho",
  "save.connection": "Muunganisho",
  "save.changes": "Mabadiliko",
} satisfies SaveStatusMessages;
