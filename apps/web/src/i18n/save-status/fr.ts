import type { SaveStatusMessages } from "./en";

/** Save symbol messages (fr). */
export const saveStatusFr = {
  "save.savedAt": "Enregistré à {time}",
  "save.notSaved": "Non enregistré",
  "save.notSavedYet": "Pas encore enregistré",
  "save.noConnection": "Pas de connexion",
  "save.noServer": "Pas de connexion au serveur.",
  "save.deviceOfflineShort": "Appareil hors ligne",
  "save.deviceOffline": "Cet appareil est hors ligne.",
  "save.reconnecting": "Reconnexion…",
  "save.connected": "Connecté",
  "save.conflictShort": "Conflit d'enregistrement",
  "save.kept.one": "{count} dessin est conservé sur cet appareil jusqu'à son enregistrement.",
  "save.kept.other": "{count} dessins sont conservés sur cet appareil jusqu'à leur enregistrement.",
  "save.notKept.one":
    "{count} dessin n'est pas conservé sur cet appareil : gardez cette page ouverte jusqu'à son enregistrement.",
  "save.notKept.other":
    "{count} dessins ne sont pas conservés sur cet appareil : gardez cette page ouverte jusqu'à leur enregistrement.",
  "save.discarded": "Modifications abandonnées (Prendre la sienne)",
  "save.bringBack": "Récupérer : {drawing} ({time})",
  "save.details": "Enregistrement et connexion",
  "save.connection": "Connexion",
  "save.changes": "Modifications",
} satisfies SaveStatusMessages;
